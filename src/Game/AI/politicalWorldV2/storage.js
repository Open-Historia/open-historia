/*! Open Historia Continuum — Political World v2 checkpoint persistence
 *
 * Checkpoints are workspace state, never scenario canon. They live in their own
 * IndexedDB store and are mirrored into a JSON backup store. The JSON mirror is
 * deliberate: if a browser rejects structured-cloning one field in the primary
 * object store, we still retain a durable serialized recovery copy instead of
 * silently falling back to volatile memory.
 */

import {
  POLITICAL_WORLD_V2_CHECKPOINT_KIND,
  POLITICAL_WORLD_V2_CHECKPOINT_VERSION,
  isPoliticalWorldV2Checkpoint,
  normalizePoliticalWorldV2Checkpoint,
} from "./checkpoint.js";

const DB_NAME = "oh-political-world-v2";
const DB_VERSION = 3;
const REVIEW_INDEX = "actorReviewIndex";
const STORE = "checkpoints";
const BACKUP_STORE = "checkpointBackups";
const BACKUP_LATEST = (scenarioId) => `latest:${scenarioId}`;
const BACKUP_PREVIOUS = (scenarioId) => `previous:${scenarioId}`;

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const clone = (value) => {
  if (value == null || typeof value !== "object") return value;
  if (typeof structuredClone === "function") return structuredClone(value);
  return JSON.parse(JSON.stringify(value));
};
const object = (value) => value && typeof value === "object" && !Array.isArray(value) ? value : {};

const memory = new Map();
let dbPromise = null;

const openDb = () => {
  if (typeof indexedDB === "undefined") return Promise.reject(new Error("no indexeddb"));
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: "scenarioId" });
        if (!db.objectStoreNames.contains(BACKUP_STORE)) db.createObjectStore(BACKUP_STORE, { keyPath: "backupId" });
        if (!db.objectStoreNames.contains(REVIEW_INDEX)) db.createObjectStore(REVIEW_INDEX, { keyPath: "reviewId" });
      };
      let blocked=false;
      request.onsuccess = () => {
        const db=request.result;
        if(blocked){db.close();return;}
        db.onversionchange=()=>{db.close();dbPromise=null;};
        resolve(db);
      };
      request.onerror = () => {dbPromise=null;reject(request.error);};
      request.onblocked = () => {blocked=true;dbPromise=null;reject(new Error("Close other OpenHistoria tabs to update saved-run storage."));};
    });
  }
  return dbPromise;
};

const withStore = async (storeName, mode, work) => {
  const db = await openDb();
  return await new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, mode);
    const request = work(tx.objectStore(storeName));
    tx.oncomplete = () => resolve(request && "result" in request ? request.result : undefined);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error("IndexedDB transaction aborted"));
  });
};

// Run summaries contain no world, raw response or backup payload. Persist
// alongside the source copy in the same transaction, so listing is cheap.
const reviewSummary=(raw,source)=>{
  if(raw?.kind!==POLITICAL_WORLD_V2_CHECKPOINT_KIND||raw.actorReviewOnly!==true||
    typeof raw.scenarioId!=="string"||!raw.scenarioId.startsWith("actor-review:"))return null;
  return {reviewId:raw.scenarioId,updatedAt:raw.updatedAt,modelCalls:Math.max(0,Math.trunc(Number(raw.modelCalls)||0)),
    totalModelCallCeiling:Math.max(0,Math.trunc(Number(raw.totalModelCallCeiling??raw.maxModelCalls)||0)),pauseReason:raw.pauseReason,source};
};
const withStores=async(names,work)=>{
  const db=await openDb();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction(names,"readwrite");
    tx.oncomplete=()=>resolve();
    tx.onerror=()=>reject(tx.error||Error("Saved-run transaction failed"));
    tx.onabort=()=>reject(tx.error||Error("Saved-run transaction aborted"));
    try{work(tx);}catch(e){try{tx.abort();}catch{/* transaction already finished */}reject(e);}
  });
};
const putWithReviewSummary=async(storeName,value,summary)=>{
  if(!summary)return withStore(storeName,"readwrite",store=>store.put(value));
  await withStores([storeName,REVIEW_INDEX],tx=>{
    tx.objectStore(storeName).put(value);
    tx.objectStore(REVIEW_INDEX).put(summary);
  });
};

const coerceCheckpoint = (candidate, expectedScenarioId = "") => {
  if (!candidate || typeof candidate !== "object") return null;
  const expected = clean(expectedScenarioId);
  const actualScenario = clean(candidate.scenarioId);
  if (expected && actualScenario && expected !== actualScenario) return null;

  if (isPoliticalWorldV2Checkpoint(candidate)) return normalizePoliticalWorldV2Checkpoint(candidate);

  // Workspace schema changes must never make expensive generated canon
  // unreachable. We only coerce objects that are unmistakably Political World
  // v2 checkpoints and still contain staged-world state.
  if (clean(candidate.kind) !== POLITICAL_WORLD_V2_CHECKPOINT_KIND) return null;
  if (!actualScenario || !object(candidate.stagedWorld)) return null;

  const migrated = {
    ...clone(candidate),
    version: POLITICAL_WORLD_V2_CHECKPOINT_VERSION,
    jobs: object(candidate.jobs),
    coverage: object(candidate.coverage),
    membership: object(candidate.membership),
    verification: object(candidate.verification),
    attempts: object(candidate.attempts),
    retryContext: object(candidate.retryContext),
    generationEntriesByPolity: object(candidate.generationEntriesByPolity),
    quality: object(candidate.quality),
  };
  return normalizePoliticalWorldV2Checkpoint(migrated);
};

const parseBackupRecord = (record, expectedScenarioId = "") => {
  if (!record) return null;
  try {
    const parsed = typeof record.json === "string" ? JSON.parse(record.json) : record.checkpoint;
    return coerceCheckpoint(parsed, expectedScenarioId);
  } catch {
    return null;
  }
};

const saveJsonBackup = async (checkpoint, backupId, indexLatest=false) => {
  const record = {
    backupId,
    scenarioId: clean(checkpoint?.scenarioId),
    scenarioDate: clean(checkpoint?.scenarioDate),
    updatedAt: clean(checkpoint?.updatedAt),
    json: JSON.stringify(checkpoint),
  };
  await putWithReviewSummary(BACKUP_STORE,record,indexLatest?reviewSummary(checkpoint,"latest"):null);
};

const findRawCandidateByDate = async (scenarioDate) => {
  const date = clean(scenarioDate);
  if (!date) return null;
  try {
    const keys=await withStore(STORE,"readonly",store=>store.getAllKeys());
    const candidates=[];
    for(const key of keys||[]){
      if(typeof key!=="string"||key.startsWith("actor-review:"))continue;
      const raw=await withStore(STORE,"readonly",store=>store.get(key));
      if(raw?.actorReviewOnly===true||clean(raw?.scenarioDate)!==date)continue;
      const candidate=coerceCheckpoint(raw);
      if(candidate)candidates.push(candidate);
    }
    if (candidates.length === 1) return candidates[0];
  } catch {
    // Try serialized backups below.
  }
  try {
    const keys=await withStore(BACKUP_STORE,"readonly",store=>store.getAllKeys());
    const candidates=[];
    for(const key of keys||[]){
      if(typeof key!=="string"||key.startsWith("latest:actor-review:")||key.startsWith("previous:actor-review:"))continue;
      const record=await withStore(BACKUP_STORE,"readonly",store=>store.get(key));
      if(record?.scenarioDate&&clean(record.scenarioDate)!==date)continue;
      const candidate=parseBackupRecord(record);
      if(candidate&&candidate.actorReviewOnly!==true&&clean(candidate.scenarioDate)===date)candidates.push(candidate);
    }
    const unique = new Map(candidates.map((candidate) => [clean(candidate.scenarioId), candidate]));
    if (unique.size === 1) return [...unique.values()][0];
  } catch {
    // No durable candidate available.
  }
  return null;
};

export const savePoliticalWorldV2Checkpoint = async (checkpoint) => {
  const normalized = normalizePoliticalWorldV2Checkpoint(checkpoint);
  if (!normalized || !clean(normalized.scenarioId)) throw new Error("Political World v2 checkpoint requires scenarioId before persistence");
  const id = clean(normalized.scenarioId);
  memory.set(id, clone(normalized));

  // Preserve the previous durable snapshot before overwriting primary state.
  try {
    const previousRaw = await withStore(STORE, "readonly", (store) => store.get(id));
    const previous = coerceCheckpoint(previousRaw, id);
    if (previous) await saveJsonBackup(previous, BACKUP_PREVIOUS(id));
  } catch {
    // A missing/blocked primary store must not prevent the new JSON mirror.
  }

  let primarySaved = false;
  try {
    await putWithReviewSummary(STORE,normalized,reviewSummary(normalized,"primary"));
    primarySaved = true;
  } catch {
    // Continue to the serialized recovery mirror below.
  }

  let backupSaved = false;
  try {
    await saveJsonBackup(normalized, BACKUP_LATEST(id),!primarySaved);
    backupSaved = true;
  } catch {
    // Current-session memory still retains the checkpoint, but the caller gets
    // an explicit persistence marker so the UI/diagnostic can surface risk.
  }

  const returned = clone(normalized);
  returned.persistence = {
    primary: primarySaved,
    backup: backupSaved,
    durable: primarySaved || backupSaved,
  };
  memory.set(id, clone(returned));
  return returned;
};

export const loadPoliticalWorldV2Checkpoint = async (scenarioId, { scenarioDate = "" } = {}) => {
  const id = clean(scenarioId);
  if (!id) return null;

  try {
    const stored = await withStore(STORE, "readonly", (store) => store.get(id));
    const recovered = coerceCheckpoint(stored, id);
    if (recovered) {
      memory.set(id, clone(recovered));
      return recovered;
    }
  } catch {
    // Try serialized durable recovery copies next.
  }

  for (const backupId of [BACKUP_LATEST(id), BACKUP_PREVIOUS(id)]) {
    try {
      const record = await withStore(BACKUP_STORE, "readonly", (store) => store.get(backupId));
      const recovered = parseBackupRecord(record, id);
      if (recovered) {
        memory.set(id, clone(recovered));
        return recovered;
      }
    } catch {
      // Keep searching.
    }
  }

  if (memory.has(id)) {
    const candidate = coerceCheckpoint(memory.get(id), id);
    if (candidate) return clone(candidate);
    memory.delete(id);
  }

  // Last-resort recovery for a scenario whose persistent id changed during a
  // save/import operation. Only auto-adopt when the scenario date identifies a
  // single Political World workspace in the whole store.
  const byDate = await findRawCandidateByDate(scenarioDate);
  if (byDate) {
    const adopted = { ...byDate, scenarioId: id };
    memory.set(id, clone(adopted));
    return adopted;
  }

  return null;
};

export const inspectPoliticalWorldV2CheckpointStorage = async (scenarioId, { scenarioDate = "" } = {}) => {
  const id = clean(scenarioId);
  const result = {
    scenarioId: id,
    scenarioDate: clean(scenarioDate),
    primary: false,
    latestBackup: false,
    previousBackup: false,
    memory: memory.has(id),
    recoverableByDate: false,
  };
  try { result.primary = Boolean(await withStore(STORE, "readonly", (store) => store.get(id))); } catch {/* best-effort storage operation */}
  try { result.latestBackup = Boolean(await withStore(BACKUP_STORE, "readonly", (store) => store.get(BACKUP_LATEST(id)))); } catch {/* best-effort storage operation */}
  try { result.previousBackup = Boolean(await withStore(BACKUP_STORE, "readonly", (store) => store.get(BACKUP_PREVIOUS(id)))); } catch {/* best-effort storage operation */}
  if (!result.primary && !result.latestBackup && !result.previousBackup) {
    result.recoverableByDate = Boolean(await findRawCandidateByDate(scenarioDate));
  }
  return result;
};

export const clearPoliticalWorldV2Checkpoint = async (scenarioId) => {
  const id = clean(scenarioId);
  if (!id) return;
  memory.delete(id);
  try { await withStore(STORE, "readwrite", (store) => store.delete(id)); } catch {/* best-effort storage operation */}
  try { await withStore(BACKUP_STORE, "readwrite", (store) => store.delete(BACKUP_LATEST(id))); } catch {/* best-effort storage operation */}
  try { await withStore(BACKUP_STORE, "readwrite", (store) => store.delete(BACKUP_PREVIOUS(id))); } catch {/* best-effort storage operation */}
  try { await withStore(REVIEW_INDEX, "readwrite", (store) => store.delete(id)); } catch {/* best-effort storage operation */}
};

export const clearPoliticalWorldV2CheckpointMemoryForTests = () => memory.clear();

// Read only keys and lightweight summaries on the normal list path.
// Legacy databases migrate lazily, one matching record at a time; no
// full-store clone, normalization, or redundant backup parsing.
const reviewPrefix=id=>"actor-review:"+encodeURIComponent(id)+":";
export const listPoliticalActorReviewCheckpoints = async (scenarioId) => {
  const prefix=reviewPrefix(scenarioId),found=new Map();
  const add=row=>{if(row?.reviewId?.startsWith(prefix)&&!found.has(row.reviewId))found.set(row.reviewId,row);};
  if(typeof indexedDB!=="undefined"){
    const [primary,backups,index]=await Promise.all([
      withStore(STORE,"readonly",s=>s.getAllKeys()),
      withStore(BACKUP_STORE,"readonly",s=>s.getAllKeys()),
      withStore(REVIEW_INDEX,"readonly",s=>s.getAll())
    ]);
    const ids=new Map();
    for(const [keys,source,start] of [[primary,"primary",""],[backups,"latest","latest:"],[backups,"previous","previous:"]]){
      for(const key of keys||[])if(typeof key==="string"&&key.startsWith(start+prefix)){
        const id=key.slice(start.length);if(!ids.has(id))ids.set(id,[]);ids.get(id).push({key,source});
      }
    }
    const summaries=new Map((index||[]).map(row=>[row.reviewId,row]));
    for(const [id,copies] of ids){
      const cached=summaries.get(id);
      if(cached?.source===copies[0].source){add(cached);continue;}
      for(const {key,source} of copies){
        const stored=await withStore(source==="primary"?STORE:BACKUP_STORE,"readonly",s=>s.get(key));
        let raw=stored;
        if(source!=="primary"){
          try{raw=typeof stored?.json==="string"?JSON.parse(stored.json):stored?.checkpoint;}catch{continue;}
        }
        const summary=reviewSummary(raw,source);
        if(!summary||summary.reviewId!==id)continue;
        add(summary);
        await withStore(REVIEW_INDEX,"readwrite",s=>s.put(summary));
        break;
      }
    }
  }
  for(const c of memory.values())add(reviewSummary(c,"memory"));
  return [...found.values()].sort((a,b)=>String(b.updatedAt||"").localeCompare(String(a.updatedAt||""))).map(({source:_,...row})=>row);
};

// Explicit user deletion is scoped and durable, unlike best-effort cleanup.
export const deletePoliticalActorReviewCheckpoints=async(scenarioId,reviewIds)=>{
  const prefix=reviewPrefix(scenarioId);
  if(!scenarioId||!Array.isArray(reviewIds)||!reviewIds.length||reviewIds.some(id=>typeof id!=="string"||!id.startsWith(prefix)))throw Error("Invalid saved-run deletion scope.");
  const ids=[...new Set(reviewIds)],known=new Set((await listPoliticalActorReviewCheckpoints(scenarioId)).map(row=>row.reviewId));
  if(ids.some(id=>!known.has(id)))throw Error("Saved review run no longer exists. Refresh the list.");
  if(typeof indexedDB!=="undefined")await withStores([STORE,BACKUP_STORE,REVIEW_INDEX],tx=>{
    for(const id of ids){
      tx.objectStore(STORE).delete(id);
      tx.objectStore(BACKUP_STORE).delete(BACKUP_LATEST(id));
      tx.objectStore(BACKUP_STORE).delete(BACKUP_PREVIOUS(id));
      tx.objectStore(REVIEW_INDEX).delete(id);
    }
  });
  for(const id of ids)memory.delete(id);
  return ids.length;
};
