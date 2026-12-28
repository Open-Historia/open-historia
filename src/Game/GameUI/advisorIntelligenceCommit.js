/*! Same native agent and project rules as the Intelligence panel. */
import { agentOrderFor } from "../../multiplayer/host/agents.js";
import { intelligencePreview } from "./advisorIntelligenceDrafts.js";

export const applyReviewedIntelligence = (world, game, preview) => {
  const player = game?.country;
  const checked = intelligencePreview(preview.order, world, player);
  if (JSON.stringify(checked) !== JSON.stringify(preview)) throw new Error("Intelligence order unavailable.");
  const { order, country } = checked;
  const apply = (source, request) => {
    const result = agentOrderFor(source, source.projects, player, request, {
      host: player, date: game.gameDate, known: name => name === country,
    });
    if (result.error) throw new Error(result.error);
    return { ...result.world, projects: result.board };
  };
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
