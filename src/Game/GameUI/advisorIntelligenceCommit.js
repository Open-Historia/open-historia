/*! Same native agent and project rules as the Intelligence panel. */
import { assertActorIdentity } from "../../../server/runtimeActorTransition.js";
import { mutateCanonicalTurnState, mutateWorldState, readGameData } from "../../runtime/gameState.js";
import { uiString, translateNow } from "../../runtime/translator.js";
import { expulsionPatch } from "../AI/agentExpulsion.js";
import { agentOrderFor } from "../../multiplayer/host/agents.js";
import { normalizeSpies } from "../../runtime/spycraft.js";
import { intelligencePreview } from "./advisorIntelligenceDrafts.js";

export const applyReviewedIntelligence = (world, game, preview) => {
  const player = game?.country;
  const checked = intelligencePreview(preview.order, world, player);
  if (JSON.stringify(checked) !== JSON.stringify(preview)) throw new Error("Intelligence order unavailable.");
  const { order, country } = checked;
  const apply = (source, request) => applyAgentOrder(source, game, request, country);
  if (order.type === "deploy") {
    const placed = apply(world, { op: "deploy", target: country });
    if (!order.focus || order.focus === "diplomacy") return placed;
    return apply(placed, { op: "focus", spy: placed.spies.at(-1).id, target: order.focus });
  }
  return apply(world, {
    op: order.type === "cancel" ? "mission" : order.type, spy: order.agentId,
    target: order.kind || order.focus || "", story: order.instructions || order.story || "",
  });
};

// Both desks use the same permission checks, project synchronization and
// owner seal. The queued writer passes the live date, never a panel copy.
const applyAgentOrder = (world, game, request, country) => {
  const result = agentOrderFor(world, world.projects, game.country, request, {
    host: game.country, date: game.gameDate, known: name => name === country,
  });
  if (result.error) throw new Error(result.error);
  return { ...result.world, projects: result.board };
};

export function applyDeskIntelligence(world, game, request, selected) {
  if (request.op === "deploy") {
    const preview = intelligencePreview({ type: "deploy", target: request.target }, world, game.country);
    return applyReviewedIntelligence(world, game, preview);
  }
  const matches = normalizeSpies(world.spies).filter(spy => spy.id === request.spy);
  const current = matches.length === 1 && matches[0];
  if (!current || !selected || selected.id !== current.id || current.owner !== selected.owner ||
      current.target !== selected.target || (request.op === "mission" &&
      (JSON.stringify(current.mission ?? null) !== JSON.stringify(selected.mission ?? null) || Boolean(request.target) === Boolean(current.mission)))) {
    throw new Error("Intelligence order unavailable.");
  }
  return applyAgentOrder(world, game, request);
}

// Routine network orders need only the world document. A public expulsion
// changes both the world and the news archive in one generation.
export async function commitIntelligenceOrder(options, expelId, apply) {
  if (!expelId) {
    return mutateWorldState(async world => apply(world, await readGameData({ force: true })), options);
  }
  const result = await mutateCanonicalTurnState(state => {
    assertActorIdentity(options.expectedActor, state.game);
    const world = apply(state.world, state.game);
    return expulsionPatch(state, world, expelId, uiString, translateNow);
  }, { expectedGameId: options.expectedGameId, strictDocuments: true, preserveApprovedEvents: true });
  if (result.skipped || result.published === false) throw new Error("Intelligence order unavailable.");
  return result;
}
