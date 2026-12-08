/*! Open Historia — the impacts a scenario author attaches to a scripted event © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Shared by the stores (normalizeScriptedEvents), the editor and the time skip,
// so it lives under server/ and imports nothing (server/serverImports.test.js).
//
// An event keeps the rows its author edits (`impactRows`) and the impacts they
// compile to (`impacts`), in the shape a time skip's own events carry them
// (gameplaySchemas.js impactsSchema). Native authored rows are instead bound
// through the native outcome receipt pipeline when their event fires.

const text = (value, max = 200) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const array = (value) => (Array.isArray(value) ? value : []);
const record = (value) => (value && typeof value === "object" && !Array.isArray(value) ? value : {});

export const SCRIPTED_IMPACT_LIMIT = 40;
export const SCRIPTED_IMPACT_REGION_LIMIT = 600;

// Each kind of row: the fields it shows and which of them must be filled.
export const SCRIPTED_IMPACT_TYPES = [
  { type: "transfer", label: "Regions change hands", fields: ["regions", "to", "from"], required: ["regions", "to"] },
  { type: "independence", label: "A new country gains regions", fields: ["name", "regions", "from", "color"], required: ["name", "regions"] },
  { type: "control", label: "Regions are occupied", fields: ["regions", "to", "from"], required: ["regions", "to"] },
  { type: "contest", label: "Regions become contested", fields: ["regions", "actor", "from"], required: ["regions", "actor"] },
  { type: "clear_contest", label: "Fighting over regions ends", fields: ["regions", "claimant"], required: ["regions"] },
  { type: "claim", label: "A country claims regions", fields: ["regions", "claimant"], required: ["regions", "claimant"] },
  { type: "drop_claim", label: "A country drops its claim", fields: ["regions", "claimant"], required: ["regions", "claimant"] },
  { type: "clear_country_claims", label: "Remove all claims on a country's territory", fields: ["polity", "claimant"], required: ["polity"] },
  { type: "annex", label: "A country is annexed", fields: ["polity", "to"], required: ["polity", "to"] },
  { type: "dissolve", label: "A country is dissolved", fields: ["polity", "to"], required: ["polity"] },
  { type: "create", label: "A new country is founded", fields: ["name", "color"], required: ["name"] },
  { type: "rename", label: "A country is renamed", fields: ["polity", "name"], required: ["polity", "name"] },
  { type: "leader", label: "New leader or government", fields: ["polity", "leader", "government"], required: ["polity"] },
  { type: "appoint_officeholder", label: "Appoint officeholder", fields: ["polity", "office", "leader"], required: ["polity", "office", "leader"] },
  { type: "vacate_office", label: "Vacate office", fields: ["polity", "office"], required: ["polity", "office"] },
  { type: "set_party_seats", label: "Set party seats", fields: ["polity", "partyId", "seats"], required: ["polity", "partyId", "seats"] },
  { type: "set_party_support", label: "Set party support", fields: ["polity", "partyId", "percent"], required: ["polity", "partyId", "percent"] },
  { type: "dissolve_party", label: "Dissolve party", fields: ["polity", "partyId"], required: ["polity", "partyId"] },
  // The land armies (src/runtime/forceOrders.js): what the story has them do, carried out by the war engine.
  // (`unitType`: one of the scenario's own troop types by its name, all of them of it; empty, as the country's army is.)
  { type: "raise", label: "A country raises troops", fields: ["polity", "count", "regions", "unitType"], required: ["polity", "count"] },
  { type: "send", label: "A country sends troops", fields: ["polity", "count", "regions", "aim", "formation"], required: ["polity", "count", "regions"] },
  { type: "posture", label: "A country changes how it fights", fields: ["polity", "posture"], required: ["polity", "posture"] },
  { type: "withdraw", label: "A country pulls its troops out", fields: ["polity", "regions"], required: ["polity", "regions"] },
  { type: "lose", label: "A country loses troops", fields: ["polity", "count", "regions"], required: ["polity", "count"] },
  { type: "relocate_capital", label: "Change a polity capital", fields: ["polity", "cityId"], required: ["polity", "cityId"] },
  { type: "start_war", label: "Start a war", fields: ["actor", "opponent", "warTitle"], required: ["actor", "opponent"] },
  { type: "install_puppet", label: "Make a polity subordinate", fields: ["polity", "overlord", "kind", "loyalty", "secrecy"], required: ["polity", "overlord", "kind", "loyalty", "secrecy"] },
];

// The words the troop rows take, as the war engine reads them (src/runtime/forceOrders.js, which server code
// cannot import): a count is a whole number from 1, or "all".
export const SCRIPTED_FORCE_AIMS = ["hold", "attack", "take"];
export const SCRIPTED_FORCE_POSTURES = ["defend", "attack", "all-out"];
export const SCRIPTED_FORCES_MOST = 12;
// The formations troops may be sent in, by the war engine's own kinds (src/runtime/forces/formationNames.js, which
// server code cannot import either: src/Game/AI/scriptedEventImpacts.test.js holds the two the same), in the order
// the engine lists them: those to hold a place, and those to take it or attack the enemy there. None is the engine's
// own choice, as the place calls for.
const HOLDING_FORMATIONS = Object.freeze(["border", "screen", "depth", "hedgehog", "coastal", "mountain", "reserve"]);
const ATTACKING_FORMATIONS = Object.freeze(["line", "wedge", "echelon-left", "echelon-right", "column", "blitzkrieg", "pincer", "encirclement", "feint"]);
export const SCRIPTED_FORCE_FORMATIONS = Object.freeze({ hold: HOLDING_FORMATIONS, attack: ATTACKING_FORMATIONS, take: ATTACKING_FORMATIONS });
// Those a row's aim may be sent in.
export const scriptedFormationsFor = (aim) => SCRIPTED_FORCE_FORMATIONS[text(aim).toLowerCase()] ?? HOLDING_FORMATIONS;
// The most formations one row may name: forceOrders.js FORCE_ORDER_COUNT_MOST, four times the 60 it was with the armies.
export const SCRIPTED_FORCE_COUNT_MOST = 240;
const FORCE_OPS = new Set(["raise", "send", "posture", "withdraw", "lose"]);
const forceCount = (value) => {
  const word = text(value).toLowerCase();
  if (word === "all") return "all";
  const number = Math.round(Number(word));
  return word && Number.isFinite(number) && number >= 1 ? String(Math.min(SCRIPTED_FORCE_COUNT_MOST, number)) : "";
};
// A name as a field of a line: no "~" in it.
const lineField = (value) => text(value, 160).replace(/~/g, " ").replace(/\s+/g, " ").trim();
// A picked region as a line's place: its name, and its key after " #" so it is found exactly.
const placeOfRegion = (region) => `region: ${lineField(region.name || region.id)} #${lineField(region.id)}`;

const TYPE_BY_KEY = Object.fromEntries(SCRIPTED_IMPACT_TYPES.map((entry) => [entry.type, entry]));
export const scriptedImpactType = (type) => TYPE_BY_KEY[text(type)] || null;
// Structural outcomes use native ledger records, not ordinary event.impacts.
export const isScriptedOfficeImpact = (type) => ["appoint_officeholder", "vacate_office"].includes(type);
export const isScriptedPartyImpact = (type) => ["set_party_seats", "set_party_support", "dissolve_party"].includes(type);
export const isScriptedPoliticalImpact = (type) => isScriptedOfficeImpact(type) || isScriptedPartyImpact(type);

// Dissolution owns existence; seats and support may coexist independently.
export const scriptedPoliticalRowsConflict = (left, right) => {
  if (isScriptedOfficeImpact(left.type) && isScriptedOfficeImpact(right.type)) return left.office === right.office;
  return isScriptedPartyImpact(left.type) && isScriptedPartyImpact(right.type)
    && left.partyId === right.partyId
    && (left.type === right.type || left.type === "dissolve_party" || right.type === "dissolve_party");
};
export const isNativeScriptedImpact = (type) => isScriptedPoliticalImpact(type) || ["start_war", "install_puppet", "relocate_capital"].includes(type);
export const nativeScriptedImpactRows = (beat) => [
  ...normalizeImpactRows(beat?.impactRows).map((row, index) => ({row, key: "event-" + index})),
  ...normalizeImpactRows(array(beat?.outcomes).find(entry => entry?.id === beat?.selectedOutcomeId)?.impactRows)
    .map((row, index) => ({row, key: "outcome-" + index})),
].filter(({row}) => isNativeScriptedImpact(row.type));

const regionList = (value) => {
  const seen = new Set();
  const out = [];
  for (const entry of array(value)) {
    const id = text(typeof entry === "string" ? entry : entry?.id, 160);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push({ id, name: text(typeof entry === "string" ? "" : entry?.name, 160) || id });
    if (out.length >= SCRIPTED_IMPACT_REGION_LIMIT) break;
  }
  return out;
};

const hexColor = (value) => (/^#[0-9a-f]{6}$/i.test(text(value)) ? text(value).toLowerCase() : "");

export const normalizeImpactRow = (input) => {
  const source = record(input);
  const definition = scriptedImpactType(source.type);
  if (!definition) return null;
  const row = { type: definition.type };
  for (const field of definition.fields) {
    if (field === "regions") row.regions = regionList(source.regions);
    else if (field === "color") { const color = hexColor(source.color); if (color) row.color = color; }
    else if (isScriptedPartyImpact(row.type) && ["partyId", "seats", "percent"].includes(field)) {
      // Never truncate an identity or a number into another valid value.
      row[field] = typeof source[field] === "string" && source[field].length <= 160 ? source[field].trim() : "";
    } else if (field === "aim") row.aim = SCRIPTED_FORCE_AIMS.includes(text(source.aim).toLowerCase()) ? text(source.aim).toLowerCase() : "hold";
    else if (field === "formation") row.formation = scriptedFormationsFor(row.aim).includes(text(source.formation).toLowerCase()) ? text(source.formation).toLowerCase() : "";
    else if (field === "posture") row.posture = SCRIPTED_FORCE_POSTURES.includes(text(source.posture).toLowerCase()) ? text(source.posture).toLowerCase() : "";
    else row[field] = isScriptedPoliticalImpact(row.type) && typeof source[field] !== "string" ? "" : text(source[field], 160);
  }
  if(row.type==="relocate_capital") row.cityName=text(source.cityName,160);
  return row;
};

export const normalizeImpactRows = (value) => array(value)
  .map(normalizeImpactRow)
  .filter(Boolean)
  .slice(0, SCRIPTED_IMPACT_LIMIT);

// "Remove all claims on a country's territory" as one regionClaims entry, in
// the engine's own shape: one claimant's claims and disputes on that country's
// land, or with allClaimants every claimant's (claimantCode then names the
// country itself, so the field still holds a real name).
export const clearCountryClaimsEntry = ({ country, claimant = "" } = {}) => {
  const name = text(country, 160);
  if (!name) return null;
  const who = text(claimant, 160);
  return who
    ? { regionId: `country: ${name}`, claimantCode: who, drop: true }
    : { regionId: `country: ${name}`, claimantCode: name, drop: true, allClaimants: true };
};

const regionRefs = (row) => array(row.regions).map((region) => ({ regionId: region.id, regionName: region.name }));
const wholeCountry = (polity) => ({ regionId: `country: ${polity}`, regionName: polity, fromCode: polity, wholeCountry: true });

const EMPTY_IMPACTS = () => ({ regionTransfers: [], regionControlOps: [], regionClaims: [], polityChanges: [], forces: [] });

// A row that is missing what it needs compiles to nothing.
export const compileImpactRows = (rowsInput) => {
  const out = EMPTY_IMPACTS();
  for (const row of normalizeImpactRows(rowsInput)) {
    if (impactRowProblems(row).length) continue;
    const from = row.from ? { fromCode: row.from } : {};
    switch (row.type) {
    case "transfer":
      for (const ref of regionRefs(row)) out.regionTransfers.push({ ...ref, ...from, toCode: row.to });
      break;
    case "independence":
      out.polityChanges.push({ operation: "create", code: row.name, ...(row.color ? { color: row.color } : {}) });
      for (const ref of regionRefs(row)) out.regionTransfers.push({ ...ref, ...from, toCode: row.name });
      break;
    case "control":
      for (const ref of regionRefs(row)) out.regionControlOps.push({ op: "control", ...ref, ...from, toCode: row.to });
      break;
    case "contest":
      for (const ref of regionRefs(row)) out.regionControlOps.push({ op: "contest", ...ref, ...from, actorCode: row.actor });
      break;
    case "clear_contest":
      for (const ref of regionRefs(row)) out.regionControlOps.push({ op: "clear_contest", ...ref, ...(row.claimant ? { claimantCode: row.claimant } : { clearAll: true }) });
      break;
    case "claim":
      for (const ref of regionRefs(row)) out.regionClaims.push({ ...ref, claimantCode: row.claimant });
      break;
    case "drop_claim":
      for (const ref of regionRefs(row)) out.regionClaims.push({ ...ref, claimantCode: row.claimant, drop: true });
      break;
    case "clear_country_claims": {
      const entry = clearCountryClaimsEntry({ country: row.polity, claimant: row.claimant });
      if (entry) out.regionClaims.push(entry);
      break;
    }
    case "annex":
      out.regionTransfers.push({ ...wholeCountry(row.polity), toCode: row.to });
      out.polityChanges.push({ operation: "dissolve", code: row.polity });
      break;
    case "dissolve":
      if (row.to) out.regionTransfers.push({ ...wholeCountry(row.polity), toCode: row.to });
      out.polityChanges.push({ operation: "dissolve", code: row.polity });
      break;
    case "create":
      out.polityChanges.push({ operation: "create", code: row.name, ...(row.color ? { color: row.color } : {}) });
      break;
    case "rename":
      out.polityChanges.push({ operation: "rename", code: row.polity, name: row.name });
      break;
    case "leader": {
      const stats = {};
      if (row.leader) stats.leader = row.leader;
      if (row.government) stats.government = row.government;
      out.polityChanges.push({ operation: "update", code: row.polity, stats });
      break;
    }
    // The land armies: one line an order. Troops are sent to, and pulled out of, each region picked (so many to
    // each; "all" only to one, impactRowProblems); troops raised
    // or lost are found nearest the first one picked (at home, or the weakest, where none is).
    case "raise":
    case "lose": {
      const place = array(row.regions)[0];
      // (A raise of one of the scenario's troop types names it after the place: the place's field empty where none
      // was picked. src/runtime/forceOrders.js)
      const unitType = row.type === "raise" ? lineField(row.unitType) : "";
      if (unitType) out.forces.push([row.type, lineField(row.polity), forceCount(row.count), place ? placeOfRegion(place) : "", unitType].join("~"));
      else out.forces.push([row.type, lineField(row.polity), forceCount(row.count), ...(place ? [placeOfRegion(place)] : [])].join("~"));
      break;
    }
    case "send":
      for (const region of array(row.regions)) out.forces.push(["send", lineField(row.polity), forceCount(row.count), placeOfRegion(region), row.aim || "hold", ...(row.formation ? [row.formation] : [])].join("~"));
      break;
    case "posture":
      out.forces.push(["posture", lineField(row.polity), row.posture].join("~"));
      break;
    case "withdraw":
      for (const region of array(row.regions)) out.forces.push(["withdraw", lineField(row.polity), placeOfRegion(region)].join("~"));
      break;
    // These rows remain in impactRows and are bound to native ledgers by the
    // time skip, not copied into a second writable set of impacts.
    case "relocate_capital":
    case "start_war":
    case "install_puppet":
    default:
      break;
    }
  }
  out.forces = out.forces.slice(0, SCRIPTED_FORCES_MOST);
  return out;
};

// What a row still needs, as field names; [] when it is complete.
export const impactRowProblems = (rowInput) => {
  const row = record(rowInput);
  const definition = scriptedImpactType(row.type);
  if (!definition) return ["type"];
  const missing = definition.required.filter((field) => (field === "regions" ? !array(row.regions).length : !text(row[field])));
  if (row.type === "leader" && !text(row.leader) && !text(row.government)) missing.push("leader");
  if (isScriptedPoliticalImpact(row.type)) {
    if (isScriptedOfficeImpact(row.type) && !["headOfState", "headOfGovernment"].includes(row.office)) missing.push("office");
    for (const field of definition.required) {
      if (typeof row[field] !== "string") missing.push(field);
    }
  }
  if (isScriptedPartyImpact(row.type) && (typeof row.partyId !== "string" || row.partyId.length > 160 || row.partyId !== row.partyId.trim())) missing.push("partyId");
  if (row.type === "set_party_seats" && (!/^(0|[1-9][0-9]*)$/.test(row.seats) || !Number.isSafeInteger(Number(row.seats)))) missing.push("seats");
  if (row.type === "set_party_support" && (!/^(0|[1-9][0-9]{0,2})(\.[0-9])?$/.test(row.percent) || Number(row.percent) > 100)) missing.push("percent");
  if (row.type === "annex" && text(row.polity) && text(row.polity) === text(row.to)) missing.push("to");
  if (definition.fields.includes("count") && text(row.count) && !forceCount(row.count)) missing.push("count");
  // "All" its troops go to one place; to several, each is sent a number.
  if (row.type === "send" && forceCount(row.count) === "all" && array(row.regions).length > 1) missing.push("allToOne");
  if (row.type === "posture" && text(row.posture) && !SCRIPTED_FORCE_POSTURES.includes(text(row.posture).toLowerCase())) missing.push("posture");
  if (row.type === "relocate_capital" && !text(row.cityId).startsWith("city:")) missing.push("cityId");
  if (row.type === "start_war" && text(row.actor) && text(row.actor) === text(row.opponent)) missing.push("opponent");
  if (row.type === "install_puppet") {
    if (text(row.polity) && text(row.polity) === text(row.overlord)) missing.push("overlord");
    if (!["protectorate", "satellite", "client"].includes(row.kind)) missing.push("kind");
    if (!["open", "covert"].includes(row.secrecy)) missing.push("secrecy");
    if (!/^(0|[1-9][0-9]{0,2})$/.test(text(row.loyalty)) || Number(row.loyalty) > 100) missing.push("loyalty");
  }
  return [...new Set(missing)];
};

// The kinds of row that would fight over one region if both named it.
const REGION_FAMILY = {
  transfer: "sovereignty",
  independence: "sovereignty",
  control: "control",
  contest: "control",
  clear_contest: "control",
  claim: "claims",
  drop_claim: "claims",
};

// Every row's problems: what it is missing, and each region another row of the
// same kind already names.
export const scriptedImpactProblems = (rowsInput) => {
  const rows = array(rowsInput);
  const firstSeen = new Map();
  return rows.map((row, index) => {
    const missing = impactRowProblems(row);
    const family = REGION_FAMILY[text(row?.type)];
    const repeated = [];
    if (isScriptedPoliticalImpact(row?.type) && !missing.length) {
      if (rows.slice(0, index).some(other => text(other?.polity) === text(row.polity) && scriptedPoliticalRowsConflict(other || {}, row))) {
        repeated.push(text(row.polity) + " / " + (row.office || row.partyId));
      }
    }
    if (family) {
      for (const region of array(row?.regions)) {
        const key = `${family}|${text(region?.id)}`;
        if (firstSeen.has(key) && firstSeen.get(key) !== index) repeated.push(text(region?.name) || text(region?.id));
        else firstSeen.set(key, index);
      }
    }
    return { missing, repeated };
  });
};

const pickFields = (entry, fields) => {
  const out = {};
  for (const field of fields) {
    const value = entry[field];
    if (typeof value === "boolean") { if (value) out[field] = true; }
    else if (Array.isArray(value)) { const list = value.map((item) => text(item, 160)).filter(Boolean); if (list.length) out[field] = list; }
    else if (value && typeof value === "object") out[field] = value;
    else if (text(value, 400)) out[field] = text(value, 400);
  }
  return out;
};

const FAMILY_FIELDS = {
  regionTransfers: { fields: ["regionId", "regionName", "fromCode", "toCode", "note", "basis", "wholeCountry"], needs: ["regionId", "toCode"] },
  regionControlOps: { fields: ["op", "regionId", "regionName", "fromCode", "toCode", "actorCode", "claimantCode", "clearAll", "note", "basis", "wholeCountry"], needs: ["op", "regionId"] },
  regionClaims: { fields: ["regionId", "regionName", "claimantCode", "drop", "allClaimants", "note"], needs: ["regionId"] },
  polityChanges: { fields: ["operation", "code", "name", "color", "aliases", "note", "stats"], needs: ["operation", "code"] },
};

// An event's attached impacts, in the time skip's own shape: the four families
// an author can write, each entry with only its own fields.
export const normalizeScriptedImpacts = (value) => {
  const source = record(value);
  const out = {};
  for (const [family, { fields, needs }] of Object.entries(FAMILY_FIELDS)) {
    const entries = array(source[family])
      .map((entry) => pickFields(record(entry), fields))
      .filter((entry) => needs.every((field) => entry[field] !== undefined))
      .slice(0, SCRIPTED_IMPACT_REGION_LIMIT);
    if (entries.length) out[family] = entries;
  }
  // The land armies' orders: lines (src/runtime/forceOrders.js reads them in full when the event is kept).
  const forces = array(source.forces)
    .map((line) => text(line, 400))
    .filter((line) => FORCE_OPS.has(line.split("~")[0].trim().toLowerCase()) && line.split("~").length >= 3)
    .slice(0, SCRIPTED_FORCES_MOST);
  if (forces.length) out.forces = forces;
  return out;
};

export const hasScriptedImpacts = (value) => Object.keys(normalizeScriptedImpacts(value)).length > 0;

// What the stores keep on an event or an outcome: the rows when there are
// any, and the impacts they compile to (or impacts written by hand).
export const scriptedImpactFields = (entry) => {
  const source = record(entry);
  const rows = normalizeImpactRows(source.impactRows);
  const impacts = normalizeScriptedImpacts(rows.length ? compileImpactRows(rows) : source.impacts);
  return {
    ...(rows.length ? { impactRows: rows } : {}),
    ...(Object.keys(impacts).length ? { impacts } : {}),
  };
};
