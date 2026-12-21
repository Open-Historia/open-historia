// This is the boundary between an already-completed project and the canonical
// map/sovereignty writer. It owns no map or fiscal state, and has no persistence.
//
// Land that cannot be GIVEN is not a failure of the turn: the region a plan
// named is not on the map, or its holder lost it while the work ran. Nothing
// the player or the model does later makes such a completion land, so a turn
// held for one was held for good, every skip refused with the same words
// (issue #1103). A caller that passes `onUnresolved` is told of each and the
// rest goes on; the caller marks it on the project as not carried out
// (gameState.js refuseProjectTerritory), so the completion never claims it.
// What WAS found and then did not land is still a failure, and holds the turn.
import { sameName } from "../../server/nameKey.js";

const asArray = (value) => (Array.isArray(value) ? value : []);
const label = (value) => String(value ?? "").trim();
const projectName = (entry) => label(entry?.projectId) || label(entry?.project) || "unknown project";

export const assertProjectTerritoryResolved = (entries, containers, unresolved) => {
  if (!Array.isArray(unresolved)) throw new Error("Project territory resolver returned no verification result.");
  if (unresolved.length) {
    const first = unresolved[0];
    throw new Error(
      `Project territory could not be resolved for ${label(first?.path) || "a completed project"}: ${label(first?.reason) || label(first?.label) || "unrecognized map region"}.`,
    );
  }
  const requested = asArray(entries);
  const resolved = asArray(containers);
  if (requested.length !== resolved.length) throw new Error("Project territory resolver omitted a completion.");
  for (let index = 0; index < requested.length; index += 1) {
    const source = requested[index];
    const result = resolved[index]?.impacts;
    if (!result) throw new Error(`Project territory resolution omitted ${projectName(source)}.`);
    // Whole-country requests may expand to many exact regions; what cannot
    // happen is a previously requested effect disappearing without a refusal.
    if (asArray(source?.regionTransfers).length && !asArray(result.regionTransfers).length) {
      throw new Error(`Project territory resolver discarded transfers for ${projectName(source)}.`);
    }
    if (asArray(source?.regionClaims).length && !asArray(result.regionClaims).length) {
      throw new Error(`Project territory resolver discarded claims for ${projectName(source)}.`);
    }
  }
};

export const assertProjectTerritoryApplied = (containers, settledWorld) => {
  if (!settledWorld || typeof settledWorld !== "object") {
    throw new Error("Project territory apply returned no canonical world.");
  }
  const sovereigns = settledWorld.regionSovereigntyOverrides || {};
  const controllers = settledWorld.regionOwnershipOverrides || {};
  const claimants = settledWorld.regionClaimants || {};
  for (const entry of asArray(containers)) {
    for (const transfer of asArray(entry?.impacts?.regionTransfers)) {
      const regionId = label(transfer?.regionId);
      const recipient = label(transfer?.toCode);
      // The territory path must not silently drop a transfer. The controller
      // may still be an occupier; the legal sovereign is the authoritative check.
      const actual = label(sovereigns[regionId]) || label(controllers[regionId]);
      if (!regionId || !recipient || !actual || !sameName(recipient, actual)) {
        throw new Error(`Project territory did not transfer sovereignty for ${regionId || "an unknown region"}.`);
      }
    }
    for (const claim of asArray(entry?.impacts?.regionClaims)) {
      if (claim?.drop) continue; // Deleting a claim has its own independent policy.
      const regionId = label(claim?.regionId);
      const actor = label(claim?.claimantCode);
      const present = asArray(claimants[regionId]).some((item) => sameName(label(item), actor));
      if (!regionId || !actor || !present) {
        throw new Error(`Project territory did not register the claim for ${regionId || "an unknown region"}.`);
      }
    }
  }
};

/**
 * Reuse the ordinary, authoritative map/event mutation pipeline as one
 * pre-persistence unit. Never publish the project completion latch separately
 * from its legal title, claims, and polity consequences.
 *
 * Dependencies are injected to keep this adapter map-agnostic and testable;
 * future canonical transaction/receipt infrastructure can replace this seam
 * without changing projectEngine's deterministic tick.
 */
export const settleProjectTerritoryWorld = async ({
  entries = [],
  world,
  colors,
  round = 0,
  resolveTransfers,
  readCatalog = null,
  applyWorldImpacts,
  renderedRegions = null,
  // async ({ entries, containers, world }) => void: may narrow each
  // container's regionTransfers and each entry's polityChanges by rule.
  keepTerritory = null,
  // ({ entry, claim, effectIndex, reason }) => void: a transfer (or claim) of
  // `entry` that cannot be placed; `effectIndex` is its place in the entry's
  // regionTransfers (or regionClaims). Without it, one unresolved holds the turn.
  onUnresolved = null,
} = {}) => {
  if (!asArray(entries).length) return { world, colors, renamedPolities: [] };
  if (typeof resolveTransfers !== "function" || typeof applyWorldImpacts !== "function") {
    throw new Error("Project territory settlement requires authoritative resolver and world writer.");
  }
  const containers = entries.map((entry, index) => ({
    event: { title: label(entry.project) },
    impacts: {
      regionTransfers: asArray(entry.regionTransfers).map((transfer) => ({ ...transfer })),
      regionClaims: asArray(entry.regionClaims).map((claim) => ({ ...claim })),
      groupOps: [],
    },
    path: `projects[${index}]`,
  }));
  let unresolved = await resolveTransfers(containers, world, { renderedRegions });
  let wanted = entries;
  if (typeof onUnresolved === "function" && Array.isArray(unresolved)) {
    const left = [];
    const lost = new Map();
    for (const item of unresolved) {
      const index = containers.findIndex((container) => container.path === label(item?.path));
      const effectIndex = Number.isInteger(item?.transferIndex) ? item.transferIndex : -1;
      // One the resolver does not say the place of cannot be marked: it holds the turn.
      if (index === -1 || effectIndex === -1) { left.push(item); continue; }
      lost.set(index, (lost.get(index) ?? new Set()).add(effectIndex));
      onUnresolved({ entry: entries[index], claim: false, effectIndex, reason: label(item.reason) || label(item.label) });
    }
    unresolved = left;
    // A claim that names nothing on the map is dropped by the resolver itself.
    wanted = entries.map((entry, index) => {
      const claims = asArray(entry.regionClaims);
      const noClaim = claims.length && !asArray(containers[index].impacts.regionClaims).length;
      if (noClaim) claims.forEach((_claim, effectIndex) => onUnresolved({ entry, claim: true, effectIndex, reason: "no region of that name" }));
      // Nothing left to move and nothing refused: the land is the receiver's already.
      const given = asArray(containers[index].impacts.regionTransfers).length > 0;
      return {
        ...entry,
        regionTransfers: given ? asArray(entry.regionTransfers).filter((_transfer, at) => !lost.get(index)?.has(at)) : [],
        regionClaims: noClaim ? [] : claims,
      };
    });
  }
  assertProjectTerritoryResolved(wanted, containers, unresolved);

  // What a rule (not a failure) leaves out — a region or polity a person plays
  // is theirs to give — is settled here, after the resolution was verified
  // whole and before the world is written; what it keeps is then checked as
  // applied like everything else.
  let plan = entries.map((entry) => ({ ...entry, polityChanges: asArray(entry.polityChanges) }));
  if (typeof keepTerritory === "function") {
    await keepTerritory({ entries: plan, containers, world });
    plan = plan.map((entry) => ({ ...entry, polityChanges: asArray(entry.polityChanges) }));
  }

  const events = plan.map((entry, index) => ({
    id: `project-done-${index}-${label(entry.date)}`,
    date: entry.date,
    title: entry.project,
    description: "",
    impacts: {
      polityChanges: asArray(entry.polityChanges),
      regionTransfers: containers[index].impacts.regionTransfers,
      regionClaims: containers[index].impacts.regionClaims,
    },
  }));
  const needsCatalog = events.some((event) => event.impacts.regionTransfers.length);
  const catalog = needsCatalog && readCatalog ? await readCatalog() : null;
  const settled = applyWorldImpacts({
    colors, events, world, motion: null, round,
    boardOnlyEventIds: events.map((event) => event.id),
    regionCatalog: catalog,
  });
  assertProjectTerritoryApplied(containers, settled?.world);
  return settled;
};
