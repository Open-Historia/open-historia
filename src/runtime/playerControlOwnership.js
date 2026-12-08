/*! Open Historia - PAC-01: explicit ownership of legacy player records. AGPL-3.0-or-later. */
// A country switch changes control, NOT ownership. The legacy root documents
// use an omitted owner to mean the current player (projects, orders, diplomatic
// threads and old spies). Materialize that meaning while the original actor
// is still established. This is a pure migration stage, NOT a switch command:
// projections, authority, sidecar documents and settlement must be ready
// before a caller is allowed to commit a different game.country.
//
// The caller must establish legacyOwner from save provenance. Do not recover
// ownership from titles, flags, generated prose, or the current country of a
// previously mis-switched save. A mixed legacy save needs an explicit repair.

import { buildOwnerAliasMap, createOwnerResolver, ownerIdentityKey } from "./ownerNames.js";
import { isBelief } from "./projects.js";

const record = value => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const clean = value => typeof value === "string" ? value.trim() : "";
const fail = message => { throw new Error("Player control: " + message); };
const same = (left,right) => Boolean(ownerIdentityKey(left)) && ownerIdentityKey(left) === ownerIdentityKey(right);

// A canonical owner may be an era/custom polity identity, not a stock ISO code.
// Resolve against the world's existing alias registry; never create a new ID.
export const actorOwnerResolver = world => createOwnerResolver(buildOwnerAliasMap(world?.polityOverrides));

const ownValue = (row, field) => {
  const value = row[field];
  if (value !== undefined && value !== null && typeof value !== "string") {
    fail("invalid " + field + " for record " + row.id);
  }
  return clean(value);
};

const pinRows = (rows, field, owner, family, { legacyProject = false } = {}) => {
  if (!Array.isArray(rows)) fail(family + " must be an array");
  const ids = new Set();
  return rows.map(row => {
    if (!record(row) || !clean(row.id) || ids.has(clean(row.id))) {
      fail(family + " contains a missing or duplicate record identity");
    }
    ids.add(clean(row.id));
    // Recovery archives preserve the original project fields. Respect older
    // owner aliases without editing them or reassigning an explicit owner.
    const explicit = ownValue(row,field) || (legacyProject ? ownValue(row,"owner") || ownValue(row,"code") : "");
    if (legacyProject && isBelief(row) && !explicit) fail("a project belief has no explicit subject owner");
    return explicit ? row : { ...row, [field]:owner };
  });
};

export const recordsOwnedByActor = (rows, actor, field, world) => {
  const resolve = actorOwnerResolver(world);
  const owner = resolve(clean(actor));
  if (!owner || !Array.isArray(rows)) fail("an explicit actor and record list are required");
  // Strict selection intentionally has no current-player fallback. A missing
  // owner at this boundary is excluded, never a grant of authority.
  return rows.filter(row => record(row) && same(resolve(ownValue(row,field)),owner));
};

export const pinLegacyActorOwnership = ({game,world,actions,chats,legacyOwner} = {}) => {
  if (!record(game) || !record(world)) fail("canonical game and world are required");
  const resolve = actorOwnerResolver(world);
  const owner = resolve(clean(legacyOwner));
  if (!owner || !same(owner,resolve(game.country))) fail("confirm the original controlling actor before migrating implicit ownership");
  if (Array.isArray(game.humanCountries) && game.humanCountries.length) fail("shared-game ownership must be reconciled separately");
  if (world.activeInteractive) fail("finish the active interactive scene first");
  if (world.projectSeatLoans || (Array.isArray(world.projects) && world.projects.some(row=>clean(row?.lentFrom)))) fail("settle outstanding project board loans first");

  const projects = pinRows(world.projects ?? [],"ownerCode",owner,"projects",{legacyProject:true});
  // A belief is not a real project. Its observer and private intelligence
  // fields are deliberately left as-is for the projection migration (PAC-02).
  const nextWorld = { ...world, projects };
  if (Object.hasOwn(world,"spies")) {
    nextWorld.spies = pinRows(world.spies,"owner",owner,"spies");
  }
  const seen = new Set(projects.map(row=>clean(row.id)));
  for (const board of Object.values(world.seatBoards ?? {})) {
    if (!Array.isArray(board)) fail("invalid seat project board");
    for (const project of board) {
      if (!record(project) || !clean(project.id) || seen.has(clean(project.id))) fail("duplicate or invalid seat project identity");
      seen.add(clean(project.id));
    }
  }
  if (Object.hasOwn(world,"projectRecoveryArchive")) {
    if (!Array.isArray(world.projectRecoveryArchive)) fail("project recovery archive must be an array");
    nextWorld.projectRecoveryArchive = world.projectRecoveryArchive.map(entry=>{
      if (!record(entry) || !record(entry.project) || !clean(entry.id) || entry.id!==entry.project.id || seen.has(clean(entry.id))) {
        fail("invalid or duplicate project recovery identity");
      }
      seen.add(clean(entry.id));
      const board = clean(entry.board) || "world";
      if (board!=="world" && !board.startsWith("seat:")) fail("invalid project recovery board");
      const archiveOwner = board==="world" ? owner : resolve(board.slice(5));
      if (!archiveOwner) fail("invalid project recovery owner");
      const [project] = pinRows([entry.project],"ownerCode",archiveOwner,"archived projects",{legacyProject:true});
      return project===entry.project ? entry : {...entry,project};
    });
  }
  // Old turn records have their own historical context, which may not be the
  // current actor. Do not retroactively label them from this migration.
  // Leave goals, native Treasury, project finance, seat boards, event audiences,
  // private knowledge, and all other canonical data untouched.
  return {
    game,
    world:nextWorld,
    actions:pinRows(actions,"ownerCode",owner,"actions"),
    chats:pinRows(chats,"player",owner,"diplomatic threads"),
  };
};
