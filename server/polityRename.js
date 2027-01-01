/*! Open Historia — polity re-keying © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// A polity is keyed by its full name everywhere: regions, colours, flags, tags,
// stats, reputation, units, spies, wars, treaties, chats, the player's standing
// goal, the game's own polity.
// Renaming a country therefore RE-KEYS it. One pass rewrites every store from
// the old name to the new one. In play the old name is kept as a former name so
// history written under it, and a model still using it, fold onto the same
// country (src/runtime/ownerNames.js buildOwnerAliasMap); the Workshop's rename
// keeps none (authoredRecord), since it re-keys everything that used it. The Workshop's
// Polities panel, an event's polityChanges (a rename, or an update that carries
// a new name) and the GM console all come through here; gameplay.js finishes
// what the world state does not carry — the game's own polity, queued orders,
// chats, flags and the stock map's baked regions. Shared with the server, so no
// src/ imports, like ownerMigration.js.
import { renameInBattlefields, renameInTransports } from "./battlefieldNames.js";
import { sameName } from "./nameKey.js";

const str = (value) => String(value ?? "").trim();
const isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const unique = (list) => [...new Set(list.map(str).filter(Boolean))];
// The game's one name fold (nameKey.js), as ownerNames.js ownerIdentityKey:
// case, accents and punctuation do not make a different country, in any
// script; a name with no letters or digits is no name.
export const samePolityName = sameName;
const mapName = (value, from, to) => (samePolityName(value, from) ? to : value);
const mapList = (list, from, to) => (Array.isArray(list) ? unique(list.map((value) => mapName(value, from, to))) : list);
// A map keyed by polity names, re-keyed: the country's own value — under its
// exact old key, else under a spelling of it — moves to the new name, where the
// old key stood. Anything else that answers to the new name is not this country
// and not any other (refuseClash refuses a name another polity has), so it is a
// leftover: an unused stock-palette colour, a flag or figures kept under a name
// nobody holds. It goes, rather than repaint or restate the renamed country —
// even when the country had no value of its own there.
const mapKeys = (record, from, to) => {
  if (!isRecord(record)) return record;
  const own = Object.prototype.hasOwnProperty.call(record, from)
    ? from
    : Object.keys(record).find((key) => samePolityName(key, from));
  const out = {};
  for (const [key, value] of Object.entries(record)) {
    if (key === own) out[to] = value;
    else if (!samePolityName(key, from) && !samePolityName(key, to)) out[key] = value;
  }
  return out;
};
const mapValues = (record, from, to) => {
  if (!isRecord(record)) return record;
  const out = {};
  for (const [key, value] of Object.entries(record)) {
    out[key] = typeof value === "string" ? mapName(value, from, to) : Array.isArray(value) ? mapList(value, from, to) : value;
  }
  return out;
};
const mapRows = (rows, mapper) => (Array.isArray(rows) ? rows.map((row) => (isRecord(row) ? mapper(row) : row)) : rows);
// The forces a scenario's author placed (src/runtime/startingForces.js): every row of its owner's follows its name.
const mapStartingForces = (value, from, to) => {
  if (!isRecord(value)) return undefined;
  const out = { ...value };
  for (const field of ["formations", "armies", "fleets", "wings"]) {
    const rows = mapRows(value[field], (row) => ({ ...row, owner: mapName(row.owner, from, to) }));
    if (rows !== undefined) out[field] = rows;
  }
  return out;
};
// A scenario's starting front with its members renamed, and the count a member was given (`counts`, keyed by name).
const mapFront = (front, from, to) => ({
  ...front,
  ...(Array.isArray(front.sides) ? { sides: front.sides.map((side) => mapList(side, from, to)) } : {}),
  ...(Array.isArray(front.counts) ? { counts: front.counts.map((own) => mapKeys(own, from, to)) } : {}),
});
// A store whose records hold the name at any depth: an institution's seats, its
// leaders, the ballots and cases before it. Every key and every whole value that
// IS the name, exactly as the game writes it, moves; an id made from a name is
// not the name (a slug is in small letters), and what a record is called or says
// is not a reference to the country.
const OWN_WORDS = new Set(["id", "name", "shortName", "title", "label", "aliases", "text", "note", "summary", "description", "reason"]);
const mapDeep = (value, from, to) => {
  if (value === from) return to;
  if (Array.isArray(value)) {
    const out = value.map((entry) => mapDeep(entry, from, to));
    return out.every((entry) => typeof entry === "string") ? [...new Set(out)] : out;
  }
  if (!isRecord(value)) return value;
  const out = {};
  for (const [key, entry] of Object.entries(value)) {
    if (key === to && Object.prototype.hasOwnProperty.call(value, from)) continue;
    out[key === from ? to : key] = OWN_WORDS.has(key) ? entry : mapDeep(entry, from, to);
  }
  return out;
};
// The world's stores read that way. Without them the country went on under its
// new name with no seat in any institution, no standing among the powers and no
// say in a blockade or an offer of peace it was a party to (issue #1095).
// (`peaceTreaties` and the other records of what was signed keep the name it was
// signed under.)
const DEEP_STORES = ["institutions", "powerStatus", "politicalSimulation", "cityPopulationBasis", "countryStatsTracking",
  "blockades", "callsToArms", "naviesRaised", "peaceOffers", "strikes", "warSettings", "socialFeed", "reports"];
// The key a name resolves to in a registry keyed by names, or "".
export const findPolityKey = (polityOverrides, name) =>
  Object.keys(isRecord(polityOverrides) ? polityOverrides : {}).find((key) => samePolityName(key, name)) ?? "";
// Every record whose display name is not its key — a save from before renames
// re-keyed, or a code-shaped key with a real name — is a rename waiting to be
// run. Two records answering to one name are left alone, and so is a display
// name the caller reserves (a real country's name on a differently keyed
// record) unless it was this polity's own name before.
export const displayNameMigrations = (world, { isReserved = () => false } = {}) => {
  const overrides = isRecord(world?.polityOverrides) ? world.polityOverrides : {};
  const keys = Object.keys(overrides);
  const out = [];
  for (const key of keys) {
    const record = overrides[key];
    const name = str(record?.name);
    if (!name || samePolityName(name, key)) continue;
    if (keys.some((other) => other !== key && samePolityName(other, name))) continue;
    const former = Array.isArray(record?.formerNames) ? record.formerNames : [];
    if (isReserved(name) && !former.some((entry) => samePolityName(entry, name))) continue;
    if (out.some((entry) => samePolityName(entry.to, name))) continue;
    out.push({ from: key, to: name });
  }
  return out;
};
const renamedRecord = (record, fromKey, to) => {
  const previous = unique([fromKey, record.name]).filter((name) => !samePolityName(name, to));
  const notNew = (name) => !samePolityName(name, to);
  const { mapLabel, mapDistinctLabel, ...rest } = record;
  return {
    ...rest,
    code: to,
    name: to,
    aliases: unique([...(Array.isArray(record.aliases) ? record.aliases : []), ...previous]).filter(notNew),
    formerNames: unique([...(Array.isArray(record.formerNames) ? record.formerNames : []), ...previous]).filter(notNew),
  };
};
// The Workshop is where a country's name is authored, not where its history
// happens, so a rename there keeps no trace of the old name (the user,
// 2026-09-24: "when renaming a country in the map editor, it shouldnt save the
// previous names"). Every reference in the document is re-keyed in the same
// step, so nothing needs the old name to find the country. Aliases that were
// old names go too; any other alias stays. A rename in play keeps its history
// (renamedRecord): events and chats written under the old name still fold onto
// the country.
const authoredRecord = (record, fromKey, to) => {
  const { formerNames, ...rest } = record;
  const old = unique([fromKey, record.name, ...(Array.isArray(formerNames) ? formerNames : [])]);
  const isOld = (name) => old.some((entry) => samePolityName(entry, name));
  return {
    ...rest,
    code: to,
    name: to,
    aliases: unique(Array.isArray(record.aliases) ? record.aliases : []).filter((name) => !isOld(name) && !samePolityName(name, to)),
  };
};

const rekeyRegistry = (registry, fromKey, to, fallback, rename = renamedRecord) => {
  const record = isRecord(registry[fromKey]) ? registry[fromKey] : fallback;
  const next = {};
  for (const [key, value] of Object.entries(registry)) {
    if (!samePolityName(key, fromKey)) next[key] = value;
  }
  next[to] = rename(record, fromKey, to);
  return next;
};
const refuseClash = (registry, fromKey, to) => {
  const clash = Object.keys(registry).find((key) => samePolityName(key, to) && !samePolityName(key, fromKey));
  if (clash) throw new Error(`"${to}" is already the name of another polity ("${clash}"); a rename cannot merge two countries.`);
};

// Political Actors are canonical political truth and carry much more than the
// public country name (private perceptions, pressures, party state, traits,
// government composition, etc.). A polity rename must therefore MOVE the
// existing actor record, never recreate it from visible stats. This helper is
// intentionally local to the shared rename seam so every rename path — event,
// Workshop and GM — preserves the same actor identity.
const findPoliticalActorKey = (politicalActors, polityName) => {
  if (!isRecord(politicalActors) || !isRecord(politicalActors.byPolity)) return "";
  const registry = politicalActors.byPolity;
  return Object.keys(registry).find((key) => {
    const actor = registry[key];
    return samePolityName(key, polityName)
      || samePolityName(actor?.polityKey, polityName)
      || samePolityName(actor?.name, polityName);
  }) ?? "";
};

const rekeyPoliticalActors = (politicalActors, fromKey, to) => {
  if (!isRecord(politicalActors) || !isRecord(politicalActors.byPolity)) return politicalActors;
  const registry = politicalActors.byPolity;
  const sourceKey = findPoliticalActorKey(politicalActors, fromKey);
  if (!sourceKey) return politicalActors;

  const clash = Object.keys(registry).find((key) => {
    if (key === sourceKey) return false;
    const actor = registry[key];
    return samePolityName(key, to)
      || samePolityName(actor?.polityKey, to)
      || samePolityName(actor?.name, to);
  });
  if (clash) {
    throw new Error(`"${to}" already has Political Actor state under "${clash}"; a rename cannot merge two political ledgers.`);
  }

  const source = isRecord(registry[sourceKey]) ? registry[sourceKey] : {};
  const moved = {
    ...source,
    polityKey: to,
    ...(samePolityName(source.name, fromKey) ? { name: to } : {}),
  };
  const byPolity = {};
  for (const [key, value] of Object.entries(registry)) {
    if (key !== sourceKey) byPolity[key] = value;
  }
  byPolity[to] = moved;
  // What every other country thinks of it is kept under its name too.
  for (const [key, actor] of Object.entries(byPolity)) {
    if (isRecord(actor?.perceptions)) byPolity[key] = { ...actor, perceptions: mapKeys(actor.perceptions, fromKey, to) };
  }
  return { ...politicalActors, byPolity };
};

// Remove only the Political World profile for one polity. This is intentionally
// narrower than deleting the polity itself: the manual Political World manager
// needs to clear a stale/generated actor without touching territory, flags,
// diplomacy or any other scenario-owned state.
export const removePoliticalActorFromWorld = (world, polityName) => {
  if (!isRecord(world)) return { world, removedKey: "" };
  const politicalActors = world.politicalActors;
  const sourceKey = findPoliticalActorKey(politicalActors, polityName);
  if (!sourceKey) return { world, removedKey: "" };
  const byPolity = { ...politicalActors.byPolity };
  delete byPolity[sourceKey];
  return {
    world: {
      ...world,
      politicalActors: { ...politicalActors, byPolity },
    },
    removedKey: sourceKey,
  };
};

// A subordination names both parties, and whoever knows of it.
const renamePuppetRow = (row, from, to) => ({
  ...row,
  overlord: mapName(row.overlord, from, to),
  puppet: mapName(row.puppet, from, to),
  ...(Array.isArray(row.knownTo)
    ? {
        knownTo: row.knownTo.map((entry) => (
          typeof entry === "string" ? mapName(entry, from, to) : isRecord(entry) ? { ...entry, polity: mapName(entry.polity, from, to) } : entry
        )),
      }
    : {}),
});
// The rename in a world: returns { world, from, to } with `from` the key the
// old name resolved to. Throws when the new name is another polity's.
// A polity that is also a group (the player leading a group, src/runtime/groups.js
// playerGroupKey) is one actor under one name: its group is re-keyed with it, the
// old name kept as a former name, and the area it controls follows.
// And a group that is the polity's force (runtime/groups.js `owner`) is its force under the new name.
const renameGroupKey = (groups, from, to) => {
  if (!isRecord(groups)) return groups;
  const own = Object.keys(groups).find((key) => samePolityName(key, from));
  const forces = Object.keys(groups).filter((key) => isRecord(groups[key]) && samePolityName(str(groups[key].owner), from));
  if (!own && forces.length === 0) return groups;
  if (own) refuseClash(groups, own, to);
  const out = {};
  for (const [key, value] of Object.entries(groups)) {
    if (key !== own) {
      out[key] = forces.includes(key) ? { ...value, owner: to } : value;
      continue;
    }
    const formerNames = unique([...(Array.isArray(value?.formerNames) ? value.formerNames : []), own])
      .filter((name) => !samePolityName(name, to))
      .slice(-12);
    out[to] = { ...(isRecord(value) ? value : {}), name: to, ...(formerNames.length ? { formerNames } : {}) };
  }
  return out;
};
export const renamePolityInWorld = (world, fromName, toName) => {
  const from = str(fromName);
  const to = str(toName);
  if (!from || !to) throw new Error("A rename needs the polity's current name and its new name.");
  const overrides = isRecord(world?.polityOverrides) ? world.polityOverrides : {};
  const fromKey = findPolityKey(overrides, from) || from;
  refuseClash(overrides, fromKey, to);
  const polityOverrides = rekeyRegistry(overrides, fromKey, to, { aliases: [], code: fromKey, color: "", name: "", note: "" });
  const next = { ...world, polityOverrides };
  const put = (field, value) => {
    if (value !== undefined) next[field] = value;
  };
  const one = (value) => mapName(value, fromKey, to);
  put("regionOwnershipOverrides", mapValues(world?.regionOwnershipOverrides, fromKey, to));
  put("regionSovereigntyOverrides", mapValues(world?.regionSovereigntyOverrides, fromKey, to));
  put("nativeStatsUnallocatedComponents", mapRows(world?.nativeStatsUnallocatedComponents, row=>({...row,sourceOwner:one(row.sourceOwner)})));
  put("regionClaimants", mapValues(world?.regionClaimants, fromKey, to));
  put("units", mapRows(world?.units, (unit) => ({ ...unit, ownerCode: one(unit.ownerCode) })));
  put("markers", mapRows(world?.markers, (marker) => ({ ...marker, ownerCode: one(marker.ownerCode) })));
  put("spies", mapRows(world?.spies, (spy) => ({ ...spy, owner: one(spy.owner), target: one(spy.target) })));
  put("wars", mapRows(world?.wars, (war) => {
    const names = entries => mapList(entries, fromKey, to);
    const next = { ...war, sideA: names(war.sideA), sideB: names(war.sideB) };
    // A conference can outlive a change of government. Keep its seats
    // current, but leave the signed articles themselves as history.
    const result = war.outcome;
    if (isRecord(result)) {
      next.outcome = { ...result, lost: names(result.lost), dissolved: names(result.dissolved) };
      if (result.chair) next.outcome.chair = one(result.chair);
      if (result.pending) next.outcome.pending = names(result.pending);
      if (result.signatures) next.outcome.signatures = mapRows(result.signatures,
        entry => ({ ...entry, country: one(entry.country) }));
    }
    return next;
  }));
  put("scenarioFronts", mapRows(world?.scenarioFronts, (front) => mapFront(front, fromKey, to)));
  put("startingForces", mapStartingForces(world?.startingForces, fromKey, to));
  // Keep the current obligation parties canonical without rewriting the
  // immutable peace source, war reference or private historical receipts.
  put("reparations",mapRows(world?.reparations,row=>({...row,payer:one(row.payer),receiver:one(row.receiver)})));
  // The sides of the battlefields those wars are fought on, and who gave each
  // standing order there.
  put("battlefields", renameInBattlefields(world?.battlefields, fromKey, to, samePolityName));
  // And the transporters on their way to them.
  put("transports", renameInTransports(world?.transports, fromKey, to, samePolityName));
  put("relations", mapRows(world?.relations, (relation) => ({ ...relation, a: one(relation.a), b: one(relation.b) })));
  // Current payment clauses follow their actual polity. Do not rewrite
  // historical Treasury occurrence labels, group tokens or the breach
  // placeholder. Preserve the list ordinal used by native clause identity.
  const renamePaymentEffects=effects=>{
    if(!isRecord(effects))return effects;
    const out={...effects};
    const party=value=>typeof value==="string"&&!/^\s*group\s*:/i.test(value)&&value.toLowerCase()!=="breaker"?one(value):value;
    for(const phase of ["onSign","perYear","monthly","onEnd","onBreak"])if(Array.isArray(effects[phase]))
      out[phase]=mapRows(effects[phase],effect=>effect.type==="payment"?{...effect,from:party(effect.from),to:party(effect.to)}:effect);
    return out;
  };
  put("agreements", mapRows(world?.agreements, (agreement) => ({
    ...agreement,
    parties: mapList(agreement.parties, fromKey, to),
    ...(agreement.brokenBy ? { brokenBy: one(agreement.brokenBy) } : {}),
    ...(agreement.effects ? { effects: renamePaymentEffects(agreement.effects) } : {}),
    ...(agreement.guarantor ? { guarantor: one(agreement.guarantor) } : {}),
    ...(agreement.beneficiary ? { beneficiary: one(agreement.beneficiary) } : {}),
  })));
  put("storylines", mapRows(world?.storylines, (storyline) => ({ ...storyline, participants: mapList(storyline.participants, fromKey, to) })));
  put("puppets", mapRows(world?.puppets, (row) => renamePuppetRow(row, fromKey, to)));
  put("projects", mapRows(world?.projects, (project) => ({ ...project, ownerCode: one(project.ownerCode) })));
  // Preserve every receipt identity and amount. Only the canonical current
  // party tokens follow a polity rename; historical source events stay intact.
  if (world?.projectFinance && typeof world.projectFinance === "object") {
    const receipts = mapRows(world.projectFinance.receipts, (receipt) => (
      receipt?.type === "authorize"
        ? {
          ...receipt,
          borrower: one(receipt.borrower),
          lenderId: receipt.lenderKind === "polity" ? one(receipt.lenderId) : receipt.lenderId,
        }
        : receipt
    ));
    put("projectFinance", {
      ...world.projectFinance,
      ...(receipts !== undefined ? { receipts } : {}),
    });
  }
  put("projectFinanceDebt", mapRows(world?.projectFinanceDebt, (row) => ({ ...row, owner: one(row.owner) })));
  // The fortified lines it holds (runtime/warGeography.js): a wall keeps its owner.
  put("fortifications", mapRows(world?.fortifications, (line) => ({ ...line, owner: one(line.owner) })));
  // The scenario's own unit types it may field (runtime/unitTypes.js).
  put("unitTypes", mapRows(world?.unitTypes, (type) => (Array.isArray(type.owners) ? { ...type, owners: mapList(type.owners, fromKey, to) } : type)));
  // How weary of war it is, and what it has left to fight with (runtime/warWeariness.js, warResources.js).
  put("warWeariness", mapRows(world?.warWeariness, (row) => ({ ...row, country: one(row.country) })));
  put("warResources", mapRows(world?.warResources, (row) => ({ ...row, country: one(row.country) })));
  put("attrition", mapRows(world?.attrition, (row) => ({ ...row, country: one(row.country) })));
  for (const field of ["countryStats", "countryStatsHistory", "countryTags", "internationalReputation", "intelligence", "playerGoals"]) {
    put(field, mapKeys(world?.[field], fromKey, to));
  }
  for (const field of DEEP_STORES) if (world?.[field]) put(field, mapDeep(world[field], fromKey, to));
  put("politicalActors", rekeyPoliticalActors(world?.politicalActors, fromKey, to));
  const groups = renameGroupKey(world?.groups, fromKey, to);
  if (groups !== world?.groups) {
    put("groups", groups);
    put("groupAreas", mapValues(world?.groupAreas, fromKey, to));
  }
  return { world: next, from: fromKey, to };
};

// The Workshop owns map/polity authoring, but several canonical records live
// outside its document. Replay its explicit identity operations before the map
// fields are overlaid onto the scenario. A map removal clears the corresponding
// Political World profile here; the Workshop's saved map already owns territory,
// registry, flags/tags and puppet deletion.
export const reconcileMapPolityAuthoringOps = (world, operations) => {
  let next = world;
  for (const operation of Array.isArray(operations) ? operations : []) {
    if (operation?.op === "rename") {
      const from = str(operation.from);
      const to = str(operation.to);
      if (from && to && !samePolityName(from, to)) next = renamePolityInWorld(next, from, to).world;
    } else if (operation?.op === "remove") {
      const key = str(operation.key);
      if(key&&Array.isArray(next?.scenarioFronts)&&next.scenarioFronts.some(front=>Array.isArray(front?.sides)&&front.sides.some(side=>Array.isArray(side)&&side.some(name=>samePolityName(name,key)))))throw new Error("Remove the polity from authored starting fronts before deleting it from the map.");
      if (key) next = removePoliticalActorFromWorld(next, key).world;
    }
  }
  return next;
};
// The stores the world does not hold. Each returns its input untouched when
// nothing matched.
export const renamePolityInColors = (colors, from, to) => mapKeys(colors, from, to);
// Flags are the exception to the leftover rule above: flags.json holds only
// authored flags, never a stock palette, so a flag under the new name while the
// old name has none is this country's own, moved there by the same rename run
// before (an undo or Intervene applying the turn again). It stays.
export const renamePolityInFlags = (flags, from, to) => (
  isRecord(flags) && !Object.keys(flags).some((key) => samePolityName(key, from)) ? flags : mapKeys(flags, from, to));
export const renamePolityInGame = (game, from, to) => {
  if (!isRecord(game)) return game;
  const countryChanged = samePolityName(game.country, from);
  const nextCountry = countryChanged ? to : game.country;
  const control = game.playerControl;
  let nextControl = control;
  if (isRecord(control) && Array.isArray(control.formerCountries)) {
    const mapped = control.formerCountries
      .map((name) => mapName(name, from, to))
      .filter((name) => name && !samePolityName(name, nextCountry));
    const deduped = [];
    for (const name of mapped) {
      if (!deduped.some((existing) => samePolityName(existing, name))) deduped.push(name);
    }
    if (deduped.length !== control.formerCountries.length
      || deduped.some((name, index) => name !== control.formerCountries[index])) {
      nextControl = { ...control, formerCountries: deduped };
    }
  }
  if (!countryChanged && nextControl === control) return game;
  return { ...game, country: nextCountry, ...(nextControl !== control ? { playerControl: nextControl } : {}) };
};
export const renamePolityInChats = (chats, from, to) =>
  mapRows(chats, (chat) => ({
    ...chat,
    countries: Array.isArray(chat.countries)
      ? chat.countries.map((country) => (
        typeof country === "string"
          ? mapName(country, from, to)
          : isRecord(country)
            ? { ...country, name: mapName(country.name, from, to), code: mapName(country.code, from, to) }
            : country
      ))
      : chat.countries,
  }));
export const renamePolityInActions = (actions, from, to) =>
  mapRows(actions, (action) => ({
    ...action,
    ...(action.ownerCode !== undefined ? { ownerCode: mapName(action.ownerCode, from, to) } : {}),
    ...(isRecord(action.fiscalApproval) && samePolityName(action.fiscalApproval.owner, from)
      ? { fiscalApproval: { ...action.fiscalApproval, owner: to } }
      : {}),
    participants: mapList(action.participants, from, to),
    invitees: mapList(action.invitees, from, to),
  }));
// On a stock map most regions carry no override: their owner is the country
// baked into the tiles. Renaming such a country has to say so for every one
// of them, or the tiles keep painting the old name where nothing overrode it.
export const expandBakedRegionsForRename = (world, regions, from, to) => {
  const overrides = { ...(isRecord(world?.regionOwnershipOverrides) ? world.regionOwnershipOverrides : {}) };
  let added = 0;
  for (const region of Array.isArray(regions) ? regions : []) {
    const id = str(region?.id);
    if (!id || Object.prototype.hasOwnProperty.call(overrides, id)) continue;
    if (!samePolityName(region?.country, from)) continue;
    overrides[id] = to;
    added += 1;
  }
  return added ? { ...world, regionOwnershipOverrides: overrides } : world;
};
// The Workshop's document: the registry record moves to the new name and the
// colour, flag, tags and city markers keyed by the old one follow. The record
// keeps no old name (authoredRecord). The map's regions live in OpenLayers and
// are re-keyed by OlMap.renameOwner.
export const renamePolityInDocument = (doc, fromName, toName) => {
  const from = str(fromName);
  const to = str(toName);
  if (!from || !to) throw new Error("A rename needs the polity's current name and its new name.");
  const polities = isRecord(doc?.polities) ? doc.polities : {};
  const fromKey = findPolityKey(polities, from) || from;
  refuseClash(polities, fromKey, to);
  const next = { ...doc, polities: rekeyRegistry(polities, fromKey, to, { name: fromKey, aliases: [] }, authoredRecord) };
  const put = (field, value) => {
    if (value !== undefined) next[field] = value;
  };
  put("colorOverrides", mapKeys(doc?.colorOverrides, fromKey, to));
  put("flags", mapKeys(doc?.flags, fromKey, to));
  put("tags", mapKeys(doc?.tags, fromKey, to));
  put("features", mapRows(doc?.features, (feature) => ({
    ...feature,
    ...(typeof feature.country === "string" ? { country: mapName(feature.country, fromKey, to) } : {}),
    ...(typeof feature.owner === "string" ? { owner: mapName(feature.owner, fromKey, to) } : {}),
  })));
  // The starting units and the puppet states follow their polity too.
  put("units", mapRows(doc?.units, (unit) => ({ ...unit, ownerCode: mapName(unit.ownerCode, fromKey, to) })));
  put("startingForces", mapStartingForces(doc?.startingForces, fromKey, to));
  // And the starting fronts it is a member of.
  put("scenarioFronts", mapRows(doc?.scenarioFronts, (front) => mapFront(front, fromKey, to)));
  put("puppets", mapRows(doc?.puppets, (row) => renamePuppetRow(row, fromKey, to)));
  // And the fortified lines it holds.
  put("fortifications", mapRows(doc?.fortifications, (line) => ({ ...line, ...(typeof line.owner === "string" ? { owner: mapName(line.owner, fromKey, to) } : {}) })));
  return next;
};
