/*! Political World Gemini request pacing. No token or daily allowance ledger. */
export const GEMINI_POLITICAL_DEFAULT_RPM=15;
export const GEMINI_POLITICAL_MAX_RPM=10000;
const WINDOW_MS=60000;
const settingKey=model=>"ai_pw_gemini_rpm:"+String(model||"").trim();
const validLimit=n=>Number.isSafeInteger(n)&&n>=0&&n<=GEMINI_POLITICAL_MAX_RPM;
const liveStorage={
  getItem:key=>globalThis.localStorage?.getItem(key),
  setItem:(key,value)=>{
    if(!globalThis.localStorage)throw new Error("Local storage is unavailable.");
    globalThis.localStorage.setItem(key,value);
  },
};
export const createGeminiPoliticalPacingSettings=({storage=liveStorage}={})=>({
  get(model){
    try{
      const raw=storage.getItem(settingKey(model));
      if(typeof raw==="string"&&/^\d+$/.test(raw)&&validLimit(Number(raw)))return Number(raw);
    }catch{/* default when local storage is unavailable */}
    return GEMINI_POLITICAL_DEFAULT_RPM;
  },
  set(model,limit){
    if(!String(model||"").trim()||!validLimit(limit))return false;
    try{storage.setItem(settingKey(model),String(limit));return true;}catch{return false;}
  },
});
export const geminiPoliticalPacingSettings=createGeminiPoliticalPacingSettings();
export const isGeminiPoliticalPacedTask=taskKey=>["politicalWorldGeneration","politicalWorldVerification"].includes(taskKey);
const abortReason=signal=>signal?.reason??new DOMException("Aborted","AbortError");
const pacingError=(failure,message)=>Object.assign(new Error(message),{providerFailure:{...failure}});
const deadlineError=()=>pacingError({kind:"rateLimited",reason:"rate limited"},"Gemini request could not wait for provider capacity before its deadline.");

// Scope: one browser runtime, actual API key + model. The private key is never
// included in status, errors, persistence or diagnostics. Quotas belonging to
// other clients/projects are not observable here. A provider 429 is authoritative.
// Only admissions are serialized; response bodies remain fully concurrent.
export function createGeminiPoliticalPacer({now=Date.now,setTimer=setTimeout,clearTimer=clearTimeout}={}){
  const buckets=new Map();
  const prune=b=>{const cutoff=now()-WINDOW_MS;while(b.sent.length&&b.sent[0]<=cutoff)b.sent.shift();};
  const nextAt=b=>{
    prune(b);
    const capacityAt=b.limit>0&&b.sent.length>=b.limit?b.sent[b.sent.length-b.limit]+WINDOW_MS:0;
    return Math.max(b.cooldownUntil,capacityAt);
  };
  const remove=(b,row)=>{
    const i=b.queue.indexOf(row);
    if(i>=0)b.queue.splice(i,1);
    row.signal?.removeEventListener("abort",row.abort);
  };
  const fail=(b,row,error)=>{remove(b,row);row.reject(error);};
  const pump=b=>{
    if(b.timer!==null){clearTimer(b.timer);b.timer=null;}
    prune(b);
    for(const row of [...b.queue]){
      const dl=typeof row.deadline==="function"?row.deadline():row.deadline;
      if(row.signal?.aborted)fail(b,row,abortReason(row.signal));
      else if(b.stopped)fail(b,row,pacingError(b.stopped.failure,b.stopped.message));
      else if(Number.isFinite(dl)&&now()>=dl)fail(b,row,deadlineError());
    }
    while(b.queue.length){
      const at=now(),eligible=nextAt(b);
      if(eligible>at){
        for(const row of [...b.queue]){
          const dl=typeof row.deadline==="function"?row.deadline():row.deadline;
          if(Number.isFinite(dl)&&eligible>=dl){fail(b,row,deadlineError());continue;}
          if(row.notedAt!==eligible){
            row.notedAt=eligible;
            try{row.onWait?.({retryAt:eligible,rpmLimit:b.limit,rpmUsed:b.sent.length});}catch{/* optional diagnostic */}
          }
        }
        if(b.queue.length)b.timer=setTimer(()=>{b.timer=null;pump(b);},Math.max(1,eligible-now()));
        return;
      }
      const row=b.queue[0];
      remove(b,row);
      try{
        if(row.signal?.aborted)throw abortReason(row.signal);
        row.beforeSend?.();
        // One admission is one outbound attempt, including refused forms and
        // network failures. Never refund a slot based on the HTTP result.
        const sentAt=now();
        b.sent.push(sentAt);
        // Start the HTTP request in the same synchronous admission, without
        // awaiting its response or allowing a later waiter to steal the slot.
        row.resolve(row.send(sentAt));
      }catch(error){row.reject(error);}
    }
  };
  return {
    open({apiKey,model,limit=GEMINI_POLITICAL_DEFAULT_RPM}){
      if(!validLimit(limit))throw new Error("Invalid Gemini Political World RPM limit.");
      for(const [key,b] of buckets){prune(b);if(!b.active&&!b.queue.length&&!b.sent.length&&b.cooldownUntil<=now())buckets.delete(key);}
      const key=JSON.stringify([apiKey,model]);
      let b=buckets.get(key);
      if(!b){b={model,limit,sent:[],queue:[],timer:null,cooldownUntil:0,active:0,stopped:null};buckets.set(key,b);}
      b.limit=limit;
      b.active++;
      let closed=false;
      const scope={};
      pump(b);
      return {
        request({signal,deadline,beforeSend,onWait}={},send){
          if(closed)return Promise.reject(new Error("Gemini pacing scope is closed."));
          if(typeof send!=="function")return Promise.reject(new Error("Gemini pacing requires an outbound request."));
          if(signal?.aborted)return Promise.reject(abortReason(signal));
          return new Promise((resolve,reject)=>{
            const row={resolve,reject,send,signal,deadline,beforeSend,onWait,notedAt:null,scope};
            row.abort=()=>{fail(b,row,abortReason(signal));pump(b);};
            b.queue.push(row);
            signal?.addEventListener("abort",row.abort,{once:true});
            pump(b);
          });
        },
        cooldown(waitMs){
          const wait=Number.isFinite(waitMs)&&waitMs>0?waitMs:WINDOW_MS;
          b.cooldownUntil=Math.max(b.cooldownUntil,now()+wait);
          pump(b);
        },
        stop(failure,message){
          // A terminal response stops queued work in this active cohort, not
          // future explicitly started runs. Already dispatched answers drain.
          if(!b.stopped)b.stopped={failure:{...failure},message:String(message)};
          pump(b);
        },
        close(){
          if(closed)return;closed=true;
          for(const row of [...b.queue])if(row.scope===scope)fail(b,row,new Error("Gemini pacing scope is closed."));
          b.active--;
          if(!b.active)b.stopped=null;
          pump(b);
        },
      };
    },
    status(){
      return [...buckets.values()].filter(b=>b.queue.length).map(b=>{
        const retryAt=nextAt(b);
        return {model:b.model,queued:b.queue.length,limit:b.limit,used:b.sent.length,retryAt};
      });
    },
  };
}
export const geminiPoliticalPacer=createGeminiPoliticalPacer();
