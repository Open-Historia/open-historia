/*! Player-reviewed game orders for the Intelligence tab. No writes on parsing or preview. */
import { COLLECTION_FOCI, MAX_ACTIVE_SPIES, OPERATION_INSTRUCTIONS_MAX, OPERATION_KINDS, activeSpies, normalizeSpies } from "../../runtime/spycraft.js";
import { collectActiveScenarioPolityKeys } from "../../runtime/scenarioPolities.js";
import { countrySearchAliases } from "../../runtime/countrySearch.js";

const fields = {
  deploy: ["target", "focus"], focus: ["agentId", "focus"], recall: ["agentId"],
  mission: ["agentId", "kind", "instructions"], cancel: ["agentId"],
  expel: ["agentId"], turn: ["agentId", "story"], story: ["agentId", "story"],
};
const clean = value => typeof value === "string" ? value.replace(/\s+/gu, " ").trim() : "";
const key = value => clean(value).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/gu, "")
  .replace(/[’']/g, "").replace(/[\s‐‑–—-]+/gu, " ");

const parse = entry => {
  const type = clean(entry?.type).toLowerCase();
  if (!Object.hasOwn(fields, type) || !Object.keys(entry).every(k => k === "type" || fields[type].includes(k))) return null;
  const order = { type };
  for (const field of fields[type]) {
    if ((type === "deploy" && field === "focus" || type === "turn" && field === "story") && !Object.hasOwn(entry, field)) continue;
    const value = clean(entry[field]);
    if (!value || value.length > OPERATION_INSTRUCTIONS_MAX) return null;
    if (field === "focus" && !COLLECTION_FOCI.includes(value)) return null;
    if (field === "kind" && !OPERATION_KINDS.includes(value)) return null;
    order[field] = value;
  }
  return order;
};

export const buildIntelligenceDrafts = (entries, problems = []) => {
  if (!Array.isArray(entries)) return [];
  const seen = new Set();
  const result = [];
  for (const entry of entries) {
    const order = parse(entry);
    const id = order && (order.agentId || "target:" + key(order.target));
    if (!order || seen.has(id) || result.length >= MAX_ACTIVE_SPIES) {
      problems.push("Invalid, duplicate or excess Intelligence order. No button was drawn for it.");
      continue;
    }
    seen.add(id);
    result.push(order);
  }
  return result;
};

const countryForDeployment = (world, label) => {
  const wanted = key(label);
  const hits = collectActiveScenarioPolityKeys(world).filter(id => {
    const country = world.polityOverrides?.[id];
    return key(id) === wanted || key(country?.name) === wanted
      || (Array.isArray(country?.aliases) && country.aliases.some(alias => key(alias) === wanted))
      || countrySearchAliases(country?.name || id, id).includes(wanted);
  });
  if (hits.length !== 1) throw new Error("Unknown country.");
  return hits[0];
};

// Project only what the player can see. A compromised source abroad still
// appears active to its owner. A foreign source is hidden until discovered.
export const intelligencePreview = (draft, world, player) => {
  const order = parse(draft);
  if (!order || !clean(player) || !world) throw new Error("Intelligence order unavailable.");
  const own = agent => (!agent.owner && key(agent.target) !== key(player)) || clean(agent.owner).toLowerCase() === clean(player).toLowerCase();
  if (order.type === "deploy") {
    const country = countryForDeployment(world, order.target);
    if (key(country) === key(player)) throw new Error("You cannot spy on yourself.");
    const mine = activeSpies(world).filter(own);
    if (mine.some(a => key(a.target) === key(country))) throw new Error("An agent is already in place.");
    if (mine.length >= MAX_ACTIVE_SPIES) throw new Error("Recall an agent before deploying another.");
    return { order, country, player };
  }
  const matches = normalizeSpies(world.spies).filter(a => a.id === order.agentId);
  const a = matches.length === 1 && matches[0];
  const foreign = ["expel", "turn", "story"].includes(order.type);
  const visible = a && (foreign
    ? a.owner && a.identified !== false && !own(a) && clean(a.target).toLowerCase() === clean(player).toLowerCase() && a.status === (order.type === "story" ? "turned" : "discovered")
    : own(a) && ["active", "turned"].includes(a.status));
  if (!visible) throw new Error("Intelligence order unavailable.");
  if (order.type === "mission" && a.mission) throw new Error("An operation is already pending.");
  if (order.type === "cancel" && !a.mission) throw new Error("No operation is pending.");
  if (order.type === "focus" && (a.focus || "diplomacy") === order.focus) throw new Error("The agent already has this focus.");
  return {
    order, country: foreign ? a.owner : a.target, player,
    ...(foreign ? {} : { focus: a.focus || "diplomacy", mission: a.mission ?? null }),
  };
};
