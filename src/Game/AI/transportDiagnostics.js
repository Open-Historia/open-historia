/*! Bounded transport observations: no endpoints, credentials, headers or raw provider payloads. */
const codes = /^(?:E[A-Z0-9_]{2,30}|UND_ERR_[A-Z_]{1,40}|ERR_[A-Z0-9_]{1,40}|[1-5][0-9]{2})$/;
const errorNames = new Set(["Error","TypeError","AbortError","TimeoutError","NetworkError","SyntaxError"]);
const kinds = new Set(["busy","spent","rateLimited","tooBig","unusable","passedOn"]);
const stages = new Set(["send","headers","error","body-error","fallback","answer","quota-wait"]);
const routes = new Set(["direct","relay","native"]);
const messages = /^(?:Failed to fetch|fetch failed|NetworkError when attempting to fetch resource\.?|Load failed|network error|Error in (?:input|body) stream|The connection closed before the model finished its answer\.)$/i;
const label = v => typeof v==="string" ? v.replace(/[\r\n]/g," ").slice(0,160) : "";
const finite = n => typeof n==="number"&&Number.isFinite(n)&&n>=0 ? Math.round(n) : undefined;
export const describeTransportFailure = error => {
  const chain=[]; let current=error;
  for(let i=0;current&&i<4;i++,current=current.cause)chain.push(current);
  const code=chain.map(e=>e.transportCode||e.code).find(v=>typeof v==="string"&&codes.test(v));
  const message=chain.map(e=>e.message).find(v=>typeof v==="string"&&messages.test(v));
  const name=chain.map(e=>e.name).find(v=>errorNames.has(v));
  const status=chain.map(e=>e.transportStatus).find(v=>Number.isInteger(v)&&v>=100&&v<=599);
  return { ...(code?{code}:{}), ...(name?{errorName:name}:{}), ...(message?{message}:{}), ...(status?{status}:{}) };
};
export const normalizeTransportEvent = row => {
  if(!stages.has(row?.stage))return null;
  const out={stage:row.stage};
  if(routes.has(row.route))out.route=row.route;
  if(errorNames.has(row.errorName))out.errorName=row.errorName;
  if(typeof row.code==="string"&&codes.test(row.code))out.code=row.code;
  if(typeof row.message==="string"&&messages.test(row.message))out.message=row.message;
  if(kinds.has(row.failureKind))out.failureKind=row.failureKind;
  if(row.failureReason==="unreachable")out.failureReason=row.failureReason;
  if(["json","sse","html","other"].includes(row.contentType))out.contentType=row.contentType;
  for(const key of ["elapsedMs","retryAt","answerChars","reasoningChars","toolArgumentChars","toolCallCount","rpmLimit","rpmUsed"])if(finite(row[key])!==undefined)out[key]=finite(row[key]);
  if(row.stage==="send"&&finite(row.sentAt)!==undefined)out.sentAt=finite(row.sentAt);
  if(typeof row.streamRequested==="boolean")out.streamRequested=row.streamRequested;
  if(row.stage==="answer"){
    if(["tool","json_schema","json_object","text_json"].includes(row.structuredMode))out.structuredMode=row.structuredMode;
    if(["tool","text","reasoning-only","empty"].includes(row.answerKind))out.answerKind=row.answerKind;
    if(["stop","length","tool_calls","function_call","content_filter","error","other","unreported"].includes(row.finishReason))out.finishReason=row.finishReason;
    if(typeof row.reasoningRequested==="boolean")out.reasoningRequested=row.reasoningRequested;
    if(typeof row.explicitReasoningControl==="boolean")out.explicitReasoningControl=row.explicitReasoningControl;
  }
  if(Number.isInteger(row.status)&&row.status>=100&&row.status<=599)out.status=row.status;
  for(const key of ["provider","model"])if(label(row[key]))out[key]=label(row[key]);
  return out;
};
const mimeKind = response => {
  const content=String(response?.headers?.get?.("content-type")||"").toLowerCase();
  return content.includes("text/event-stream")?"sse":content.includes("json")?"json":content.includes("html")?"html":"other";
};
export const observeProviderTransport = async (route, request, observer, {streamRequested}={}) => {
  const start=Date.now();
  const note=event=>{try{observer?.(normalizeTransportEvent({route,...event}));}catch{/* optional diagnostic */}};
  note({stage:"send",streamRequested});
  try {
    const response=await request();
    note({stage:"headers",status:response.status,contentType:mimeKind(response),elapsedMs:Date.now()-start});
    return response;
  } catch(error) {
    note({stage:"error",...describeTransportFailure(error),elapsedMs:Date.now()-start});
    if(observer&&error&&typeof error==="object"&&Object.isExtensible(error))error.transportReported=true;
    throw error;
  }
};
export const structuredAnswerKind = result => result?.toolInput ? "tool" : String(typeof result==="string"?result:result?.rawText||result?.chatText||"").trim() ? "text" : result?.reasoningText ? "reasoning-only" : "empty";
export const resolvePinnedModelEntries = (entries,pin) => {
  const entry=entries.find(e=>e.id===pin?.id);
  if(!entry||!pin?.model||entry.provider!==pin.provider||entry.model!==pin.model)throw new Error("Pinned benchmark model is no longer configured. Select a model for a new review.");
  let custom;
  try { custom=JSON.parse(entry.customParams||"{}"); } catch { /* ordinary malformed custom parameters are ignored */ }
  if(custom && typeof custom==="object" && Object.hasOwn(custom,"model") && custom.model!==pin.model) throw new Error("Pinned benchmark model changed before request");
  return {entries:[entry],preferredEntryId:entry.id};
};

// Only a known Ollama Cloud endpoint gets an explicit off control. Do not send
// an unsupported value to arbitrary OpenAI-compatible servers. Settings and
// custom provider parameters remain user choices.
export function politicalFactReasoningOff({endpoint,enabled,taskKey}){
  if(enabled||taskKey!=="politicalWorldGeneration")return {};
  try{
    const url=new URL(endpoint);
    if(url.protocol==="https:"&&url.hostname==="ollama.com")return {reasoning_effort:"none"};
  }catch{/* no inference about arbitrary endpoints */}
  return {};
}
// A draft-scoped recovery preference changes only the starting channel of
// an already budgeted request. The provider setting remains the user's choice.
export const politicalFactRetryMode = ({configured,compatible,toolName,preferJsonSchema}) =>
  compatible&&toolName==="submit_political_facts"&&preferJsonSchema===true&&(configured==="auto"||!configured)?"json_schema":configured;
export function structuredResponseObservation({data,mode,text="",reasoning="",toolRaw="",toolInput=null,reasoningRequested,explicitReasoningControl,streamRequested}){
  const choice=data?.choices?.[0],finish=choice?.finish_reason;
  return normalizeTransportEvent({stage:"answer",structuredMode:mode,
    answerKind:toolInput?"tool":text.trim()||toolRaw.trim()?"text":reasoning.trim()?"reasoning-only":"empty",
    finishReason:!finish?"unreported":["stop","length","tool_calls","function_call","content_filter","error"].includes(finish)?finish:"other",
    answerChars:text.length,reasoningChars:reasoning.length,toolArgumentChars:toolRaw.length,
    toolCallCount:Array.isArray(choice?.message?.tool_calls)?choice.message.tool_calls.length:0,
    reasoningRequested,explicitReasoningControl,streamRequested});
}
