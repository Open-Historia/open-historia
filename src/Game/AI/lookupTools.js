// Lookup tools: what the model can ASK for instead of being handed everything.
//
// A structured task (a timeline jump, a game-master command, action
// suggestions) used to receive the whole campaign inline and then guess the
// exact names and ids it needed for map operations. With these tools declared
// beside the task's output tool, the model looks things up first — the exact
// powers on the map, one power's regions, a region by name, a region's
// neighbours, a city's region, a power's situation, recent events, the war
// ledger, a chat, the units — and only then calls the output tool. Every
// answer here is built from the live campaign and the rendered map, and every
// name in it is spelled as the map spells it.
//
// Import-light on purpose: the executor is a pure function of a context the
// caller builds (lookupContext), so it runs in node tests and in the harness.

import { containsWords, editDistance, foldRegionKey, matchRegionName, nearestRegionNames, spellingDistance } from "./regionMatch.js";
import { readNameRef, regionNamer } from "./nameRefs.js";
import { divisionOf, divisionsOf } from "../../runtime/dividedRegions.js";
import { baseCountryOf, buildAreaIndex, findArea, splitTerritories } from "./namedAreas.js";
import { eventPartyNames } from "./eventParties.js";
import { readEventPlace } from "./eventPlaces.js";
import { toCountryName } from "../../runtime/ownerNames.js";
import { getPoliticalProfile } from "../../runtime/politicalActors.js";
import { militaryPower } from "../../runtime/militaryPower.js";
import { buildPoliticalKnowledgeView, POLITICAL_KNOWLEDGE_LEVELS } from "../../runtime/politicalKnowledge.js";
import { normalizeInstitutions } from "../../runtime/institutions.js";
import { isBelief, isProjectOpen } from "../../runtime/projects.js";
import { describeEffects } from "../../runtime/projectEngine.js";
import { gameDateDayNumber } from "../../runtime/gameDates.js";
import { livePuppetsFor } from "../../runtime/puppets.js";
import { findGroupKey, groupRegions, normalizeGroupAreas, normalizeGroups } from "../../runtime/groups.js";
import {
  SIMULATION_AUDIENCE,
  audienceIncludes,
  audiencePolities,
  audienceSeesChat,
  audienceSeesEvent,
  isSimulationAudience,
  normalizeAudience,
  spyAsSeenBy,
} from "./audience.js";

const clean = (value) => String(value ?? "").trim();
const array = (value) => (Array.isArray(value) ? value : []);
const clampInt = (value, min, max, fallback) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(n)));
};

const text = (description) => ({ type: "string", description });
const integer = (description) => ({ type: "integer", description });
const object = (description, properties, required = []) => ({
  type: "object",
  description,
  properties,
  required,
  additionalProperties: false,
});

export const LOOKUP_TOOL_NAMES = Object.freeze([
  "list_powers",
  "list_regions",
  "find_region",
  "region_info",
  "find_city",
  "power_info",
  "recent_events",
  "war_ledger",
  "chat_history",
  "list_units",
  "contested_regions",
  "list_projects",
  "relations_between",
  "storylines",
  "region_history",
  "path_between",
  "spy_network",
  "border_between",
  "map_around",
  "list_cities",
  "political_actor",
  "list_institutions",
  "institution_info",
]);

export const LOOKUP_TOOLS = Object.freeze([
  {
    name: "list_powers",
    description:
      "Every power on the map, by its EXACT name (the only spelling any owner field accepts), with how many "
      + "regions it holds; a polity that holds none (a government in exile, the polity of a group of the same name) "
      + "is listed as landless. Call this before naming a power you have not seen spelled in this conversation.",
    schema: object("Optional filter.", { query: text("Optional substring to filter names by (case-insensitive).") }),
  },
  {
    name: "list_regions",
    description:
      "The regions one power currently holds, by name. Use the exact power name from list_powers. Paged: "
      + "pass offset to continue. Copy the names EXACTLY into regionTransfers / regionControlOps / regionClaims, each as \"region: <name>\". "
      + "Or pass group instead of owner for every region a group controls, with each region's owner: the names a groupOps entry lists.",
    schema: object("Which power, or which group.", {
      owner: text("The power's exact name."),
      group: text("Instead of owner: a group's exact name."),
      offset: integer("First region to return (default 0)."),
      limit: integer("How many to return (default 200, max 300)."),
    }),
  },
  {
    name: "find_region",
    description:
      "Find map regions by name — exact, with an administrative suffix ('Kharkiv Oblast'), or a transliteration "
      + "a letter or two off. Returns up to 8 candidates with their exact names and current owners; choose one and use "
      + "its name. Optionally restrict to one power's regions.",
    schema: object("What to find.", {
      name: text("The region name as you know it."),
      owner: text("Optional: only regions held by this exact power name."),
    }, ["name"]),
  },
  {
    name: "region_info",
    description:
      "One region in full: exact name, controller, legal sovereign, claimants, the group controlling it if any, cities inside it, and its "
      + "neighbouring regions with their owners (who could reach it, whose land it borders).",
    schema: object("Which region.", { region: text("The region's name (from list_regions / find_region); with its owner in brackets where two powers hold one of that name.") }, ["region"]),
  },
  {
    name: "find_city",
    description:
      "Find a city by name and learn which region contains it (the region to move if the city changes hands), "
      + "with the region's owner and the city's population.",
    schema: object("Which city.", { name: text("The city name.") }, ["name"]),
  },
  {
    name: "power_info",
    description:
      "One power's situation: regions held, wars it is in, its relations ledger, claims it asserts and claims "
      + "against it, who directs it or whom it directs (subordinations), reputation, intelligence rating, tags, its authored description, unit count, and recorded statistics including calculated military power when available. "
      + "Use the exact name from list_powers.",
    schema: object("Which power.", { name: text("The power's exact name.") }, ["name"]),
  },
  {
    name: "recent_events",
    description:
      "The most recent timeline events (newest last): date, title, summary, and what each moved on the map. "
      + "Optionally only the events a power or a place is part of.",
    schema: object("How many, about what.", {
      limit: integer("How many events (default 12, max 40)."),
      about: text("Optional exact power name or region/city name to filter by."),
    }),
  },
  {
    name: "war_ledger",
    description: "Every war the world records, with its status and participants, plus formal agreements in force.",
    schema: object("No arguments.", {}),
  },
  {
    name: "chat_history",
    description:
      "The diplomatic conversation between the player and one power: the last messages, newest last, of the live thread "
      + "with the latest word. When there are several threads with that power, threads lists them all (id, title, participants, "
      + "closed or not); pass chatId to read another.",
    schema: object("Which power.", {
      with: text("The other power's exact name."),
      limit: integer("How many messages (default 12, max 40)."),
      chatId: text("Optional: the id of one thread from threads."),
    }, ["with"]),
  },
  {
    name: "list_units",
    description: "Military units on the map (name, type, owner, strength, posture, where), optionally one power's. An order on a unit names it exactly as listed here.",
    schema: object("Optional filter.", { owner: text("Optional exact power name.") }),
  },
  {
    name: "contested_regions",
    description:
      "Every region whose controller differs from its legal sovereign or that carries active claims: "
      + "occupations, disputes, irredentist claims — the map's non-normal territorial state.",
    schema: object("No arguments.", {}),
  },
  {
    name: "list_projects",
    description:
      "The Projects & Operations board: long-running programmes with owner, status, funding, progress, expected finish, "
      + "cost a month, next checkpoint, last update and what completing them does. Open entries by default.",
    schema: object("Optional filters.", {
      owner: text("Optional exact power name; omit for every power's projects."),
      status: text("open (default), closed, or all."),
    }),
  },
  {
    name: "relations_between",
    description:
      "The diplomatic relation between two exact powers: score (-100..100), status, summary, when it last moved; "
      + "the agreements between them, whether they are at war with each other, and whether one directs the other (subordinations).",
    schema: object("The two powers.", { a: text("One power's exact name."), b: text("The other power's exact name.") }, ["a", "b"]),
  },
  {
    name: "storylines",
    description:
      "The world's persistent storylines (the processes already in motion): id, kind, title, status, participants, "
      + "pressure and momentum, when they started, and their current state. Continue these rather than restarting them.",
    schema: object("Optional filters.", {
      participant: text("Optional exact power name: only storylines it takes part in."),
      status: text("Optional status filter (active, dormant, resolved...)."),
    }),
  },
  {
    name: "region_history",
    description:
      "How one region changed hands over the campaign: every recorded transfer, control change and claim, oldest first, "
      + "with the event that carried it; plus who holds it now.",
    schema: object("Which region.", { region: text("The region's name (from list_regions / find_region); with its owner in brackets where two powers hold one of that name.") }, ["region"]),
  },
  {
    name: "path_between",
    description:
      "The shortest chain of neighbouring regions from one region to another, each with its owner: whose land a force "
      + "must cross, whether two powers touch, how far a front is. Adjacency is the map's own.",
    schema: object("Endpoints.", {
      fromRegion: text("Start region's name."),
      toRegion: text("Destination region's name."),
      maxSteps: integer("Give up beyond this many steps (default 12, max 40)."),
    }, ["fromRegion", "toRegion"]),
  },
  {
    name: "spy_network",
    description:
      "Espionage as the ledger records it: the agents a power runs abroad (target, status, cover, since when, whether suspected) "
      + "and the foreign agents known or suspected on its soil. All powers when no owner is given.",
    schema: object("Optional filter.", { owner: text("Optional exact power name.") }),
  },
  {
    name: "border_between",
    description:
      "The frontier between two powers: every pair of neighbouring regions where one power's region touches the "
      + "other's, by name on both sides. Use it to see where two powers meet before writing an offensive, "
      + "a border incident or a cession; an empty result means they share no land border.",
    schema: object("The two powers.", {
      a: text("One power's exact name."),
      b: text("The other power's exact name."),
      limit: integer("How many pairs (default 40, max 120)."),
    }, ["a", "b"]),
  },
  {
    name: "map_around",
    description:
      "Who owns what around one region: the region itself and every region within a few neighbour steps, each with "
      + "its owner and sovereign and the group controlling it if any, grouped by owner. A bounded local map — use it instead of asking for whole powers.",
    schema: object("The centre and the radius.", {
      region: text("The centre region's name (from find_region / list_regions)."),
      steps: integer("How many neighbour steps out (default 1, max 3)."),
    }, ["region"]),
  },
  {
    name: "list_cities",
    description:
      "Cities on the map with the region each sits in and that region's owner, largest first; optionally one power's, "
      + "optionally capitals only.",
    schema: object("Optional filters.", {
      owner: text("Optional exact power name: only cities in its regions."),
      capitalsOnly: { type: "boolean", description: "Only cities marked as capitals." },
      limit: integer("How many (default 40, max 200)."),
    }),
  },
  {
    name: "political_actor",
    description:
      "Canonical political state for one polity. The simulation may read the full actor; polity-scoped audiences receive only their own canonical state or a foreign polity's public political projection. A lookup never grants authority to act for a polity.",
    schema: object("Which polity.", { polity: text("Canonical polity name or known alias.") }, ["polity"]),
  },
  {
    name: "list_institutions",
    description:
      "Canonical institutions in the campaign: identity, kind, status and membership count. Optionally filter to institutions containing one polity.",
    schema: object("Optional membership filter.", { member: text("Optional polity name.") }),
  },
  {
    name: "institution_info",
    description:
      "Canonical institution identity, membership and governance/business state. The simulation can inspect the full canonical workspace; polity-scoped audiences only receive full formal business for institutions they belong to. Membership never grants authority to decide for another member.",
    schema: object("Which institution.", { institution: text("Institution id, name or short name.") }, ["institution"]),
  },

]);

// The groups (runtime/groups.js): actors that are not countries, each
// controlling an area of regions that stay their countries'. A list of their
// own, apart from LOOKUP_TOOLS, for a conversation that asks about them when
// they come up rather than carrying them in every message: the advisor
// (main.jsx advisorGroupLookups). The narrator's tasks already read every group
// in their prompts (gameplay.js buildGroupsContext), and region_info names the
// group that controls a region. executeLookup answers these for any caller.
export const GROUP_LOOKUP_TOOLS = Object.freeze([
  {
    name: "list_groups",
    description:
      "Every group on the map in full: an actor that is not a country (an armed group, a cartel, a militia, a movement, an outbreak), "
      + "controlling an area of regions that still belong to their countries. Each by its EXACT name, with what it is, its former "
      + "names, how many regions it controls and in which countries, and every region it controls with the country each belongs to. "
      + "One call answers everything about the groups.",
    schema: object("Optional filter.", {
      country: text("Optional: only groups controlling regions of this country (its exact name)."),
    }),
  },
  {
    name: "group_info",
    description:
      "One group in full, by its exact name or a former name. Only needed when list_groups cut a group's region list short "
      + "(moreRegions): this lists up to 500 of its regions.",
    schema: object("Which group.", { name: text("The group's exact name.") }, ["name"]),
  },
]);
export const GROUP_LOOKUP_TOOL_NAMES = Object.freeze(GROUP_LOOKUP_TOOLS.map((tool) => tool.name));

// Groups switched off for a game (server/gameFeatures.js): the same functions,
// told nothing about groups, and list_regions without its group parameter. The
// context is built without them too (buildLookupContext `groups`), so no answer
// names one.
const WITHOUT_GROUP_MENTIONS = [
  [" (a government in exile, the polity of a group of the same name)", " (a government in exile)"],
  [" Or pass group instead of owner for every region a group controls, with each region's owner: the names a groupOps entry lists.", ""],
  ["Which power, or which group.", "Which power."],
  [", the group controlling it if any,", ","],
  [" and the group controlling it if any,", ","],
];
const withoutGroupMentions = (value) => WITHOUT_GROUP_MENTIONS.reduce((out, [from, to]) => out.split(from).join(to), value);
export const LOOKUP_TOOLS_WITHOUT_GROUPS = Object.freeze(LOOKUP_TOOLS.map((tool) => {
  const { group: _group, ...properties } = tool.schema.properties ?? {};
  return {
    ...tool,
    description: withoutGroupMentions(tool.description),
    schema: { ...tool.schema, description: withoutGroupMentions(tool.schema.description), properties },
  };
}));
export const lookupToolsFor = ({ groups = true } = {}) => (groups ? LOOKUP_TOOLS : LOOKUP_TOOLS_WITHOUT_GROUPS);

// The instruction that goes with the tools.
export const LOOKUP_DIRECTIVE = [
  "[Lookup tools]",
  "You have lookup functions beside your output function. They answer from the live campaign and the rendered map, and every name they return is spelled exactly as the map spells it.",
  "The prompt above carries the powers with their region counts, the last few events, a short view of the chats and the main contested regions. Region names, older events, full conversations, the rest of the contested map, the board and the ledgers are behind the functions.",
  "Rules:",
  "1. Before you write ANY regionTransfers, regionControlOps or regionClaims entry, look the region up (find_region or list_regions) and copy its exact name into the entry, as \"region: <name>\". Never guess a region name, and never write an id. And the reverse holds: an event that narrates a capture, occupation, liberation or cession MUST carry that entry, with the name you looked up — narration alone never moves the map.",
  "2. Every owner field (fromCode, toCode, ownerCode, claimantCode, actorCode) must use a power's exact name from the live map briefing above or a lookup result. Reuse an exact name already supplied; for an unfamiliar power use list_powers with a targeted query or power_info. A short form, a translation or a code names nobody.",
  "3. Who owns what around a place comes from map_around (one region and its surroundings, grouped by owner) and border_between (where two powers' regions touch); region_info for one region's neighbours; find_city when you know the city but not the region. Never ask for a whole power's regions just to see a front.",
  "4. What is already in motion is on the ledgers: storylines, list_projects, war_ledger, relations_between, spy_network. Continue those rather than restarting them. A polity's politics (government, factions, goals) is political_actor; an institution's members and open business are list_institutions and institution_info.",
  "5. You have at most THREE lookup rounds, and the first is the one that counts: call every function you will need in the same turn (every region you will name, every power you will check, the front you will move on) rather than one per turn.",
  "6. Then call the output function once with the complete answer. Do not narrate your lookups.",
].join("\n");

// The directive with the number of rounds the task really has in rule 5:
// LOOKUP_DIRECTIVE as it is for three, the number written out otherwise (six
// with no request limit, requestBudget.js lookupRoundLimit).
const ROUND_WORDS = ["NO", "ONE", "TWO", "THREE", "FOUR", "FIVE", "SIX", "SEVEN", "EIGHT", "NINE", "TEN"];
export const lookupDirective = ({ rounds = 3 } = {}) => {
  const count = Math.max(0, Math.round(Number(rounds) || 0));
  if (count === 3) return LOOKUP_DIRECTIVE;
  const word = ROUND_WORDS[count] ?? String(count);
  return LOOKUP_DIRECTIVE.replace("at most THREE lookup rounds", `at most ${word} lookup round${count === 1 ? "" : "s"}`);
};

// ---------------------------------------------------------------------------
// Context: the indexes the executor answers from. Built once per task by the
// caller from the bundle, the rendered region catalog and the cities.
// ---------------------------------------------------------------------------

// The group (runtime/groups.js) whose area holds a region, with what it is.
const groupOf = (context, regionId) => {
  const name = clean(context.world?.groupAreas?.[regionId]);
  const record = name ? context.world?.groups?.[name] : null;
  if (!record) return {};
  const description = clean(record.description).slice(0, 400);
  return { controlledByGroup: { name, ...(description ? { description } : {}) } };
};

const STOCK_REGION_ID = /^[A-Z]{3}\.\d+(?:_\d+)?$/;

const bboxOf = (geometry) => {
  if (!geometry) return null;
  let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity;
  const visit = (coords) => {
    if (!Array.isArray(coords)) return;
    if (typeof coords[0] === "number") {
      const x = coords[0]; const y = coords[1];
      if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
      return;
    }
    for (const entry of coords) visit(entry);
  };
  visit(geometry.coordinates);
  return Number.isFinite(minX) ? [minX, minY, maxX, maxY] : null;
};

const ADJACENCY_GAP_DEGREES = 0.05;
const bboxesTouch = (a, b) =>
  a && b && a[0] <= b[2] + ADJACENCY_GAP_DEGREES && b[0] <= a[2] + ADJACENCY_GAP_DEGREES
  && a[1] <= b[3] + ADJACENCY_GAP_DEGREES && b[1] <= a[3] + ADJACENCY_GAP_DEGREES;

const pointInRing = ([x, y], ring) => {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const [xi, yi] = ring[i]; const [xj, yj] = ring[j];
    if (((yi > y) !== (yj > y)) && (x < ((xj - xi) * (y - yi)) / ((yj - yi) || Number.EPSILON) + xi)) inside = !inside;
  }
  return inside;
};
const pointInGeometry = (point, geometry) => {
  if (!geometry || !Array.isArray(point)) return false;
  const polygons = geometry.type === "Polygon" ? [geometry.coordinates] : geometry.type === "MultiPolygon" ? geometry.coordinates : [];
  return polygons.some((polygon) => Array.isArray(polygon) && polygon.length && pointInRing(point, polygon[0])
    && !polygon.slice(1).some((hole) => pointInRing(point, hole)));
};

// The middle of a region's box, or for one that crosses the antimeridian (its
// box wider than half the world: Alaska, Chukotka, Fiji) the middle of the box
// its longitudes make read on the far side, 0 to 360: a plain box put Alaska
// at longitude 0, in the middle of Europe, the nearest region to anything there
// (a dissolved Germany's land went to the United States: runtime/warEndings.js).
const centroidOf = (region, bbox) => {
  const lng = Number(region?.lng); const lat = Number(region?.lat);
  if (Number.isFinite(lng) && Number.isFinite(lat)) return [lng, lat];
  if (!bbox) return null;
  if (bbox[2] - bbox[0] <= 180) return [(bbox[0] + bbox[2]) / 2, (bbox[1] + bbox[3]) / 2];
  let min = Infinity; let max = -Infinity;
  const visit = (coords) => {
    if (!Array.isArray(coords)) return;
    if (typeof coords[0] === "number") {
      const x = coords[0] < 0 ? coords[0] + 360 : coords[0];
      if (x < min) min = x; if (x > max) max = x;
      return;
    }
    for (const entry of coords) visit(entry);
  };
  visit(region?.geometry?.coordinates);
  if (!Number.isFinite(min)) return [(bbox[0] + bbox[2]) / 2, (bbox[1] + bbox[3]) / 2];
  const middle = (min + max) / 2;
  return [middle > 180 ? middle - 360 : middle, (bbox[1] + bbox[3]) / 2];
};
const NEAREST_CENTROID_DEGREES = 2.5;
const distanceSquared = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2;

/**
 * Build the executor's context.
 *   regions   [{ id, name, geometry?, lng?, lat?, adjacencies?, aliases?, country? }] — the RENDERED map's regions
 *   world     the world state (regionOwnershipOverrides, regionSovereigntyOverrides,
 *             regionClaimants, polityOverrides, wars, relations, agreements, storylines,
 *             countryStats, units?, customCities)
 *   cities    [{ name, coordinates: [lng, lat], population?, capital? }]
 *   events    the save's events (array or round-keyed object), oldest first
 *   chats     the save's chats
 *   units     [{ id, name, type, ownerCode, strength, posture, regionId, lng, lat }]
 *   player    the player's polity name
 *   audience  who is asking (audience.js). Seven of these functions answer from
 *             material a government keeps to itself — chat_history,
 *             spy_network, list_projects, political_actor, institution_info and
 *             the subordinations of power_info and relations_between — and they
 *             answer only what this audience could know. Every structured task
 *             that carries lookups today is the narrator, so the default is the
 *             narrator; a surface that speaks AS a polity (a leader, an envoy,
 *             the advisor) MUST pass a viewer, or it can read the player's
 *             letters to everyone else through a function call.
 *   groups    false when groups are switched off for the game
 *             (server/gameFeatures.js): the world is read without its groups
 *             and their areas, so no answer names one.
 */
export const buildLookupContext = ({ regions = [], world = {}, cities = [], events = [], chats = [], units = [], player = "", audience = SIMULATION_AUDIENCE, groups = true } = {}) => {
  if (!groups) world = { ...world, groups: {}, groupAreas: {} };
  const overrides = world?.regionOwnershipOverrides ?? {};
  const sovereignty = world?.regionSovereigntyOverrides ?? {};
  const claimants = world?.regionClaimants ?? {};
  const polities = world?.polityOverrides ?? {};

  const list = array(regions).filter((region) => region && clean(region.id));
  const byId = new Map();
  const ownerOf = (region) => clean(overrides[clean(region.id)] ?? region.owner ?? region.country ?? "");
  const rows = list.map((region) => {
    const id = clean(region.id);
    const row = {
      id,
      name: clean(region.name) || id,
      owner: ownerOf(region),
      // The country it belongs to by geography, whoever holds it (namedAreas.js).
      base: baseCountryOf(region, toCountryName),
      sovereign: clean(sovereignty[id]) || "",
      aliases: array(region.aliases).map(clean).filter(Boolean),
      geometry: region.geometry ?? null,
      bbox: bboxOf(region.geometry ?? null),
      // Its region type (a scenario's own, e.g. one marked water: regionTypes.js).
      typeId: clean(region.typeId),
      adjacencies: array(region.adjacencies).map(clean).filter(Boolean),
      stock: STOCK_REGION_ID.test(id),
    };
    row.centroid = centroidOf(region, row.bbox);
    byId.set(id, row);
    return row;
  });

  // Owner index: exact names only (the standardised-name rule).
  const ownerRows = new Map(); // owner label -> rows
  for (const row of rows) {
    if (!row.owner) continue;
    if (!ownerRows.has(row.owner)) ownerRows.set(row.owner, []);
    ownerRows.get(row.owner).push(row);
  }
  // The parts a power holds of regions held in parts (runtime/dividedRegions.js) that are another's in the records:
  // owner label -> [{ row, percent }]. Ground it owns: a power that holds only such parts is not landless.
  const partRows = new Map();
  for (const [regionId, division] of divisionsOf(world, (id) => clean(world?.groupAreas?.[id]) || clean(byId.get(id)?.owner))) {
    const row = byId.get(regionId);
    if (!row) continue;
    for (const part of division.parts) {
      if (part.name === row.owner) continue;
      if (!partRows.has(part.name)) partRows.set(part.name, []);
      partRows.get(part.name).push({ row, percent: part.percent });
    }
  }
  const ownerByFold = new Map();
  const declareOwner = (raw, label) => { const key = foldRegionKey(raw); if (key && !ownerByFold.has(key)) ownerByFold.set(key, label); };
  for (const label of ownerRows.keys()) declareOwner(label, label);
  for (const label of partRows.keys()) declareOwner(label, label);
  for (const [token, record] of Object.entries(polities)) {
    // A record keyed by a legacy code maps onto the label the map's owners use.
    const label = ownerRows.has(token) ? token : ownerRows.has(clean(record?.name)) ? clean(record.name) : token;
    declareOwner(token, label);
    declareOwner(record?.name, label);
    for (const alias of array(record?.aliases)) declareOwner(alias, label);
  }
  const resolveOwner = (token) => ownerByFold.get(foldRegionKey(token)) ?? "";
  // A territory or dependency by its own name (namedAreas.js): the regions that
  // belong to it by geography, whoever holds them. Built when first asked for.
  let areaIndex = null;
  const areaNamed = (token) => {
    areaIndex ??= buildAreaIndex(rows.map((row) => ({ ...row, country: row.base, countryCode: "" })), { fold: foldRegionKey });
    const area = findArea(areaIndex, token, { toName: toCountryName, fold: foldRegionKey });
    return area ? { name: area.name, rows: area.regions.map((region) => byId.get(region.id)).filter(Boolean) } : null;
  };
  // What a power holds beyond its own country, as [{ name, rows }]: an area that
  // is not its own and that no polity of the game is named after.
  const territoriesOf = (owner) => splitTerritories(ownerRows.get(owner) ?? [], {
    ownerKey: foldRegionKey(owner),
    isPolity: (key) => ownerByFold.has(key),
    fold: foldRegionKey,
  }).territories.map((territory) => ({ name: territory.name, rows: territory.regions }));
  // Polities in the present that hold no region of this map: a government in
  // exile, a landless country from the Countries tab, the polity of a player who
  // leads a group. Each by the label resolveOwner answers with, so a name
  // list_powers gives back resolves in every other function.
  const landless = [];
  for (const [token, record] of Object.entries(polities)) {
    const status = clean(record?.status).toLowerCase();
    if (status && status !== "active") continue;
    const label = resolveOwner(token);
    if (label && !ownerRows.has(label) && !partRows.has(label) && !landless.includes(label)) landless.push(label);
  }

  // Neighbours: the map author's declared adjacencies when the catalog carries
  // them (either direction counts), else bounding-box adjacency from geometry —
  // cheap, and an over-approximation that only ever adds a diagonal neighbour,
  // never drops a real one. Computed on demand per region and cached.
  const declaredAdjacency = new Map();
  for (const row of rows) {
    for (const other of row.adjacencies) {
      if (!byId.has(other) || other === row.id) continue;
      if (!declaredAdjacency.has(row.id)) declaredAdjacency.set(row.id, new Set());
      if (!declaredAdjacency.has(other)) declaredAdjacency.set(other, new Set());
      declaredAdjacency.get(row.id).add(other);
      declaredAdjacency.get(other).add(row.id);
    }
  }
  const neighbourCache = new Map();
  const neighboursOf = (row) => {
    if (neighbourCache.has(row.id)) return neighbourCache.get(row.id);
    const declared = declaredAdjacency.get(row.id);
    const found = declared
      ? [...declared].map((id) => byId.get(id)).filter(Boolean)
      : row.bbox
        ? rows.filter((other) => other !== row && bboxesTouch(row.bbox, other.bbox))
        : [];
    neighbourCache.set(row.id, found);
    return found;
  };

  const cityRows = array(cities).map((city) => ({
    name: clean(city.name ?? city.city),
    aliases: array(city.aliases).map(clean).filter(Boolean),
    coordinates: Array.isArray(city.coordinates) ? city.coordinates : null,
    population: Number(city.population) || 0,
    capital: clean(city.capital),
  })).filter((city) => city.name && city.coordinates);
  // The region a city sits in: the polygon that contains it when the map's
  // geometry is at hand, else the nearest region centroid (the catalog always
  // carries centroids), reported as approximate.
  const cityRegionCache = new Map();
  const placeCity = (city) => {
    const key = `${city.name}|${city.coordinates.join(",")}`;
    if (cityRegionCache.has(key)) return cityRegionCache.get(key);
    let placed = null;
    const inside = rows.find((row) => row.bbox && row.geometry
      && city.coordinates[0] >= row.bbox[0] && city.coordinates[0] <= row.bbox[2]
      && city.coordinates[1] >= row.bbox[1] && city.coordinates[1] <= row.bbox[3]
      && pointInGeometry(city.coordinates, row.geometry));
    if (inside) placed = { row: inside, approximate: false };
    else {
      let best = null; let bestDistance = NEAREST_CENTROID_DEGREES ** 2;
      for (const row of rows) {
        if (!row.centroid || row.geometry) continue;
        const distance = distanceSquared(row.centroid, city.coordinates);
        if (distance < bestDistance) { bestDistance = distance; best = row; }
      }
      if (best) placed = { row: best, approximate: true };
    }
    cityRegionCache.set(key, placed);
    return placed;
  };
  const regionOfCity = (city) => placeCity(city)?.row ?? null;
  const citiesInRegion = (row) => cityRows.filter((city) => regionOfCity(city) === row);

  const readers = normalizeAudience(audience);
  const eventList = (Array.isArray(events) ? events : Object.values(events ?? {}).flat())
    .filter((event) => event && typeof event === "object" && audienceSeesEvent(readers, event));

  // A region an answer names from a record that keys it by id (an event's map
  // changes, a project's effects): its name, "region: X" where that could be
  // another region or a country (nameRefs.js). Made when first asked for.
  let namer = null;
  const regionRef = (record) => (namer ??= regionNamer(rows, {
    countries: Object.entries(polities).flatMap(([token, entry]) => [token, entry?.name]),
  }))(record?.regionId) || writtenRegion(record);

  return {
    rows, byId, regionRef, ownerRows, partRows, landless, resolveOwner, areaNamed, territoriesOf, neighboursOf, cityRows, regionOfCity, placeCity, citiesInRegion,
    world, polities, claimants, sovereignty, events: eventList, chats: array(chats), units: array(units), player: clean(player),
    audience: readers,
    ...(groups ? {} : { groupsOff: true }),
  };
};

// ---------------------------------------------------------------------------
// The places events list, answered before anyone asks
// ---------------------------------------------------------------------------
//
// A lookup function lets the model ask who holds Mariupol. But asking is a round
// trip: the whole prompt goes out again, and on a free key requests are what run
// out (requestBudget.js). For a task whose input is a handful of finished events,
// the question can be answered beforehand: each event lists the places it is
// about in its own `places` field ("region: Crimea", "city: Mariupol, country:
// Ukraine"; eventPlaces.js reads them), and its operations name their regions.
// placesListed hands each of those over with who controls it now, who lawfully
// owns it where that differs, and who claims it.
//
// `entries` are { kind, name, country } (eventPlaces.js readEventPlace). Each is
// found by its exact name, the map's own or an alias, marks, case and spacing
// aside, as the kind it was given and nothing else: a region by its name (or the
// map's id for it), a city by its name, answering with the region it stands in.
// Where several answer, the one held by the `country` written beside it, or none.
// Never read out of an event's words: "there should be absolutely no keywording
// done in this game anywhere" (the owner, 2026-11-13). Reading the words for
// the map's names missed every name in a sentence written without spaces
// (Chinese, Japanese, Thai), and found a region called Salmon in a salmon run.
export const PLACES_NAMED_LIMIT = 40;

const sameKey = (a, b) => Boolean(a) && a === b;
const heldBy = (row, country) => Boolean(row) && (sameKey(foldRegionKey(row.owner), country) || sameKey(foldRegionKey(row.sovereign), country));
const onlyOne = (named, held) => (held.length === 1 ? held[0] : named.length === 1 ? named[0] : null);

export const placesListed = (context, entries, { limit = PLACES_NAMED_LIMIT } = {}) => {
  if (!context) return [];
  const found = [];
  const seen = new Set();
  for (const entry of array(entries)) {
    if (found.length >= Math.max(0, limit)) break;
    const kind = clean(entry?.kind);
    const name = clean(entry?.name);
    if (!name || (kind !== "region" && kind !== "city")) continue;
    const key = foldRegionKey(name);
    const country = foldRegionKey(entry?.country);
    let row = null;
    let place = null;
    if (kind === "region") {
      const named = context.byId?.has(name)
        ? [context.byId.get(name)]
        : array(context.rows).filter((candidate) => foldRegionKey(candidate.name) === key || array(candidate.aliases).some((alias) => foldRegionKey(alias) === key));
      row = onlyOne(named, country ? named.filter((candidate) => heldBy(candidate, country)) : []);
      if (!row) continue;
      place = { place: name, kind, ...(row.name !== name ? { region: row.name } : {}) };
    } else {
      const named = array(context.cityRows)
        .filter((city) => foldRegionKey(city.name) === key || array(city.aliases).some((alias) => foldRegionKey(alias) === key))
        .map((city) => ({ city, row: context.regionOfCity?.(city) ?? null }));
      const pick = onlyOne(named, country ? named.filter((candidate) => heldBy(candidate.row, country)) : []);
      if (!pick) continue;
      row = pick.row;
      place = { place: name, kind, region: row ? row.name : "not on this map" };
    }
    const seenKey = `${kind}|${key}|${row?.id ?? ""}`;
    if (seen.has(seenKey)) continue;
    seen.add(seenKey);
    if (row) {
      const claimants = array(context.claimants?.[row.id]).map(clean).filter(Boolean);
      Object.assign(place, {
        controller: row.owner || "unowned",
        ...(row.sovereign && row.sovereign !== row.owner ? { lawfulOwner: row.sovereign } : {}),
        ...(claimants.length ? { claimants } : {}),
      });
    }
    found.push(place);
  }
  return found;
};

// ---------------------------------------------------------------------------
// Executor
// ---------------------------------------------------------------------------

const regionBrief = (row) => ({ name: row.name, owner: row.owner || "unowned" });

// The region a lookup was asked about: by its NAME, which is all a result ever
// gives it (nameRefs.js) — "Kharkiv", "region: Kharkiv", and "Kharkiv
// (Ukraine)" where two powers hold a region of that name. The map's own key
// for it is read too, for a caller that has one. { row } or { error }.
const regionOfRef = (context, written, ownerHint = "") => {
  const raw = clean(written);
  if (!raw) return { error: "Name the region." };
  if (context.byId.has(raw)) return { row: context.byId.get(raw) };
  const ref = readNameRef(raw);
  if (ref.bracket && context.byId.has(ref.bracket)) return { row: context.byId.get(ref.bracket) };
  const key = foldRegionKey(ref.name);
  const named = context.rows.filter((row) => foldRegionKey(row.name) === key || row.aliases.some((alias) => foldRegionKey(alias) === key));
  if (named.length === 1) return { row: named[0] };
  if (named.length > 1) {
    for (const hint of [ref.bracket, ref.country, ownerHint].map(clean).filter(Boolean)) {
      const owner = context.resolveOwner(hint) || hint;
      const held = named.filter((row) => clean(row.owner).toLowerCase() === clean(owner).toLowerCase());
      if (held.length === 1) return { row: held[0] };
    }
    const holders = [...new Set(named.map((row) => row.owner || "nobody"))];
    return { error: `${named.length} regions are called "${ref.name}", held by ${holders.join(", ")}. Say which, as "${ref.name} (<owner>)".` };
  }
  // The one region the search finds alone, by spelling (matchRegionName); every
  // answer gives the region's own name, which the model then writes.
  const near = matchRegionName(ref.name, context.rows, { maxFuzzy: 1 });
  if (near?.region) return { row: near.region };
  const nearest = nearestRegionNames(ref.name, context.rows);
  const offer = nearest.length ? ` Nearest names: ${nearest.map((name) => `"${name}"`).join(", ")}.` : "";
  return { error: `No region is called "${ref.name}".${offer} Use find_region or list_regions for the names this map uses.` };
};

// How many regions a group lists: list_groups gives every group in full, each
// region list up to LIST_GROUP_REGIONS and all of them together up to
// LIST_GROUPS_REGION_BUDGET, so a world of great insurgencies still answers in
// one call of bounded size; group_info lists one group's up to GROUP_INFO_REGIONS.
const LIST_GROUP_REGIONS = 200;
const LIST_GROUPS_REGION_BUDGET = 1500;
const GROUP_INFO_REGIONS = 500;

// One group as both functions answer it.
const groupInFull = (groupName, group, rows, limit) => ({
  name: groupName,
  ...(group.description ? { description: group.description } : {}),
  ...(group.formerNames?.length ? { formerNames: group.formerNames } : {}),
  regionsControlled: rows.length,
  inCountries: countriesOf(rows),
  regions: rows.slice(0, limit).map(regionBrief),
  ...(rows.length > limit ? { moreRegions: rows.length - limit } : {}),
});

// The world's groups and the regions each controls, as rows of this map. An
// area row this map does not render is left out rather than named by its id.
const groupsOnMap = (context) => {
  const groups = normalizeGroups(context.world?.groups);
  const areas = groupRegions(normalizeGroupAreas(context.world?.groupAreas, groups));
  const rowsOf = (name) => array(areas[name]).map((id) => context.byId.get(clean(id))).filter(Boolean);
  return { groups, rowsOf };
};
// How many of these regions each country holds, most first.
const countriesOf = (rows) => {
  const counts = new Map();
  for (const row of rows) {
    const owner = row.owner || "unowned";
    counts.set(owner, (counts.get(owner) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([country, regions]) => ({ country, regions }));
};

// The power names closest to one the map does not know, best first: a name that
// contains it or sits inside it ("russia" in "russian federation"), a whole word
// ahead of a fragment and the nearer length first, then a spelling a letter or
// two off. Suggestions only: the name asked for still names nobody.
const DID_YOU_MEAN = 8;
const powerLabels = (context) => [...context.ownerRows.keys(), ...array(context.landless)];
const closestPowers = (context, token) => {
  const key = foldRegionKey(token);
  if (key.length < 2) return [];
  const ranked = [];
  for (const label of powerLabels(context)) {
    const folded = foldRegionKey(label);
    const [shorter, longer] = folded.length <= key.length ? [folded, key] : [key, folded];
    const at = shorter.length >= 3 ? longer.indexOf(shorter) : -1;
    let rank = -1;
    if (at >= 0) rank = (at === 0 || longer[at - 1] === " " ? 0 : 500) + (longer.length - shorter.length);
    else {
      const max = Math.max(1, Math.floor(key.length / 3));
      const distance = editDistance(key, folded, max);
      if (distance <= max) rank = 1000 + distance;
    }
    if (rank >= 0) ranked.push({ label, rank });
  }
  return ranked
    .sort((x, y) => x.rank - y.rank || x.label.localeCompare(y.label))
    .slice(0, DID_YOU_MEAN)
    .map(({ label }) => label);
};

const unknownPower = (context, token) => {
  const didYouMean = closestPowers(context, token);
  if (didYouMean.length) {
    return {
      error: `"${clean(token)}" is not a power on this map. Owner names are exact. The closest exact names are in didYouMean; call list_powers for the rest.`,
      didYouMean,
    };
  }
  return {
    error: `"${clean(token)}" is not a power on this map. Owner names are exact. Call list_powers for the exact names.`,
    powers: powerLabels(context).sort().slice(0, 60),
  };
};

const stringsIn = (value, depth = 0, out = []) => {
  if (depth > 4 || value == null) return out;
  if (typeof value === "string") out.push(value);
  else if (Array.isArray(value)) for (const entry of value) stringsIn(entry, depth + 1, out);
  else if (typeof value === "object") for (const entry of Object.values(value)) stringsIn(entry, depth + 1, out);
  return out;
};

// Whether `names` hold the power `owner` (a label resolveOwner answers with),
// each name exactly as the map spells it or as one of its codes and aliases.
const namesPower = (context, names, owner) => array(names)
  .some((name) => context.resolveOwner(typeof name === "string" ? name : name?.name || name?.code) === owner);

// The names an event records, for recent_events' `about`: its parties
// (eventParties.js: who decided it, who fought in it and on which war's sides,
// the countries among its places, every polity or group its operations name),
// the places it lists (as the map found them, or as written where it found
// none), and the regions its operations move, by the map's name and aliases
// and by the name the operation was written with. Never its title or
// description: they were searched for the name as well, so "Kharkiv" found an
// event about Kharkiv Oblast's neighbours, and an event told in another
// language than the map's names was found by nothing it said.
const REGION_KEYED_IMPACTS = ["regionTransfers", "regionControlOps", "regionClaims"];
const eventRecordNames = (context, event) => {
  const names = eventPartyNames(event, { wars: context.world?.wars });
  const region = (id) => {
    const row = context.byId.get(clean(id));
    if (row) names.push(row.name, ...row.aliases);
  };
  for (const place of array(event?.places)) {
    if (typeof place === "string") {
      names.push(readEventPlace(place)?.name);
    } else {
      names.push(place?.name);
      region(place?.regionId);
    }
  }
  const impacts = event?.impacts ?? {};
  for (const key of REGION_KEYED_IMPACTS) {
    for (const op of array(impacts[key])) {
      region(op?.regionId);
      names.push(op?.regionName);
    }
  }
  return names.map(clean).filter(Boolean);
};

// Whether an event records `about`: one of its names, spelled as the map
// spells it (foldRegionKey: case, marks and spacing aside), or the same power
// under another of its exact names (resolveOwner: a code, an alias).
const eventIsAbout = (context, event, about) => {
  const wanted = new Set([foldRegionKey(about), foldRegionKey(context.resolveOwner(about))].filter(Boolean));
  return eventRecordNames(context, event)
    .some((name) => wanted.has(foldRegionKey(name)) || wanted.has(foldRegionKey(context.resolveOwner(name))));
};

// `regionRef(record)`: what the region a record keys by id is called
// (buildLookupContext), never the id.
const writtenRegion = (record) => clean(record?.regionName) || "an unnamed region";
const eventBrief = (event, regionRef = writtenRegion) => {
  const impacts = event?.impacts ?? {};
  const moved = [
    ...array(impacts.regionTransfers).map((t) => `${regionRef(t)} -> ${t.toCode}`),
    ...array(impacts.regionControlOps).map((op) => `${op.op}: ${regionRef(op)}${op.toCode ? ` -> ${op.toCode}` : ""}`),
    ...array(impacts.regionClaims).map((c) => `${c.drop ? "claim dropped" : "claim"}: ${regionRef(c)} by ${c.claimantCode}`),
  ];
  return {
    id: clean(event.id),
    date: clean(event.date),
    title: clean(event.title),
    summary: clean(event.description).slice(0, 400),
    ...(moved.length ? { mapChanges: moved.slice(0, 20) } : {}),
  };
};

const warSides = (war) => {
  const sideA = array(war?.sideA).map(clean).filter(Boolean);
  const sideB = array(war?.sideB).map(clean).filter(Boolean);
  if (sideA.length || sideB.length) return { sideA, sideB };
  // A record from before the two sides: its own list of belligerents, never
  // every string the record holds (its title, its cause).
  const named = stringsIn(war?.sides ?? war?.participants ?? war?.belligerents ?? war?.aggressors ?? []);
  return { sideA: [...new Set(named)].slice(0, 12), sideB: [] };
};
const warBrief = (war) => {
  const { sideA, sideB } = warSides(war);
  return {
    id: clean(war?.id),
    status: clean(war?.status) || "active",
    title: clean(war?.title || war?.name),
    ...(sideB.length ? { sideA, sideB } : {}),
    participants: [...new Set([...sideA, ...sideB])].slice(0, 24),
    since: clean(war?.startedDate || war?.startedAt || war?.startDate || war?.since),
    ...(war?.cause ? { cause: clean(war.cause).slice(0, 300) } : {}),
    ...(war?.note ? { note: clean(war.note).slice(0, 300) } : {}),
  };
};
const warBetween = (war, a, b) => {
  const { sideA, sideB } = warSides(war);
  const has = (side, name) => side.some((entry) => foldRegionKey(entry) === foldRegionKey(name));
  return (has(sideA, a) && has(sideB, b)) || (has(sideA, b) && has(sideB, a));
};

// One entry as a lookup answers it: by name (an op finds an entry by its name),
// with what the engine knows of it (runtime/projectEngine.js): progress, when it
// should be done, its cost and funding, its next checkpoint, and what it does.
const projectBrief = (project, regionRef = writtenRegion) => {
  const effects = project?.onComplete && typeof project.onComplete === "object" ? project.onComplete : null;
  const mapEffects = effects ? [
    ...array(effects.regionTransfers).map((t) => `transfer ${regionRef(t)} -> ${t.toCode}`),
    ...array(effects.regionClaims).map((c) => `claim ${regionRef(c)} by ${c.claimantCode}`),
    ...array(effects.polityChanges).map((p) => `polity ${p.code || p.name}`),
  ] : [];
  const plan = project?.plan && typeof project.plan === "object" ? project.plan : null;
  const next = array(plan?.milestones).find((entry) => !entry?.reached && !entry?.missed);
  return {
    name: clean(project?.name),
    kind: clean(project?.kind),
    owner: clean(project?.ownerCode || project?.owner),
    status: clean(project?.status) || "active",
    ...(clean(project?.stallReason) ? { stalledFor: clean(project.stallReason) } : {}),
    funding: clean(project?.funding) || "normal",
    progress: Math.floor(Number(project?.progress) || 0),
    ...(project?.secrecy && clean(project.secrecy) !== "public" ? { secrecy: clean(project.secrecy) } : {}),
    summary: clean(project?.summary).slice(0, 300),
    startedAt: clean(project?.startedAt),
    ...(project?.ongoing ? { ongoing: true } : { expectedFinish: clean(project?.targetDate) }),
    ...(plan ? { monthlyCost: Number(plan.monthlyCost) || 0, durationDays: Number(plan.durationDays) || 0 } : {}),
    ...(next ? { nextCheckpoint: { title: clean(next.title), atProgress: Number(next.atProgress) || 0 } } : {}),
    ...(array(plan?.effects).length ? { effects: describeEffects(plan.effects, { owner: clean(project?.ownerCode) }) } : {}),
    lastUpdate: clean(project?.lastUpdate).slice(0, 300),
    ...(mapEffects.length ? { onComplete: mapEffects.slice(0, 12) } : {}),
    // No country's work, only what the board's service was made to believe
    // (runtime/projectEngine.js isBelief): only the narrator is shown one.
    ...(isBelief(project) ? { notReal: "planted on the service whose board it is: nobody works on it" } : {}),
  };
};
// One board entry as `audience` may know it, or null. See list_projects. A
// belief is known to the narrator and its believer's board alone: never to the
// country it is about, which runs no such thing.
const projectAsSeenBy = (audience, project, player) => {
  if (!project || typeof project !== "object") return null;
  if (isSimulationAudience(audience)) return project;
  if (isBelief(project)) return null;
  const owner = clean(project.ownerCode || project.owner) || clean(player);
  if (owner && audienceIncludes(audience, owner)) return project;
  const secrecy = clean(project.secrecy).toLowerCase() || "public";
  if (secrecy === "public") return project;
  if (secrecy === "restricted") {
    // Known to exist, and no more: no summary, progress, milestones or effects.
    return { id: project.id, name: project.name, kind: project.kind, ownerCode: owner, status: project.status, secrecy };
  }
  return null;
};

// The board's own rule (runtime/projects.js), case-folded because a lookup world
// can carry a status as the model wrote it.
const projectIsOpen = (project) => isProjectOpen({ status: clean(project?.status).toLowerCase() });

const storylineBrief = (storyline) => ({
  id: clean(storyline?.id),
  kind: clean(storyline?.kind),
  title: clean(storyline?.title),
  status: clean(storyline?.status) || "active",
  participants: array(storyline?.participants).map(clean).filter(Boolean),
  pressure: Number(storyline?.pressure) || 0,
  momentum: Number(storyline?.momentum) || 0,
  startedDate: clean(storyline?.startedDate),
  lastUpdatedDate: clean(storyline?.lastUpdatedDate),
  state: clean(storyline?.state).slice(0, 500),
});

const spyBrief = (spy) => ({
  id: clean(spy?.id),
  owner: clean(spy?.owner),
  target: clean(spy?.target),
  status: clean(spy?.status),
  ...(spy?.deployedAt ? { since: clean(spy.deployedAt) } : {}),
  ...(spy?.coverStory ? { cover: clean(spy.coverStory).slice(0, 200) } : {}),
  ...(spy?.suspected ? { suspected: true } : {}),
});

// A thread's latest dated message, as a game day number, or null. Walks back
// past messages that carry no date (an opener saved without one).
const messageDate = (message) => clean(message?.gameDate || message?.date || message?.time);
const lastChatDay = (chat) => {
  const messages = array(chat?.messages);
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const day = gameDateDayNumber(messageDate(messages[i]));
    if (day !== null) return day;
  }
  return null;
};
const chatIsClosed = (chat) => (clean(chat?.status).toLowerCase() === "closed" ? 1 : 0);
const chatThreadBrief = (chat) => {
  const messages = array(chat?.messages);
  const dated = [...messages].reverse().map(messageDate).find((date) => gameDateDayNumber(date) !== null);
  return {
    id: clean(chat?.id),
    title: clean(chat?.title),
    participants: array(chat?.countries).map((country) => clean(country?.name ?? country)).filter(Boolean),
    ...(chatIsClosed(chat) ? { status: "closed" } : {}),
    ...(clean(chat?.institutionId) ? { institutionId: clean(chat.institutionId) } : {}),
    messages: messages.length,
    ...(dated ? { lastMessageDate: dated } : {}),
  };
};

// Who directs whom (world.puppets), as `audience` may know it: the narrator the
// standing truth, loyalty and who has found out included; a viewer what its
// governments believe still stands (runtime/puppets.js), a loyalty band only as
// the overlord and never another's covert arrangement it has not uncovered.
const subordinationsFor = (context, involves) => {
  const world = context.world ?? {};
  if (isSimulationAudience(context.audience)) {
    return array(world.puppets)
      .filter((row) => clean(row?.status || "active").toLowerCase() === "active" && involves(row))
      .map((row) => ({
        overlord: clean(row.overlord),
        puppet: clean(row.puppet),
        kind: clean(row.kind),
        secrecy: clean(row.secrecy) === "covert" ? "covert" : "open",
        ...(Number.isFinite(Number(row.loyalty)) ? { loyalty: Number(row.loyalty) } : {}),
        ...(clean(row.startedDate) ? { since: clean(row.startedDate) } : {}),
        ...(clean(row.secrecy) === "covert"
          ? { alsoKnownTo: array(row.knownTo).map((entry) => clean(entry?.polity ?? entry)).filter(Boolean) }
          : {}),
      }));
  }
  const seen = new Map();
  for (const viewer of audiencePolities(context.audience)) {
    for (const row of livePuppetsFor(world, viewer)) {
      if (!involves(row) || seen.has(row.id || `${row.overlord}|${row.puppet}`)) continue;
      seen.set(row.id || `${row.overlord}|${row.puppet}`, {
        overlord: row.overlord,
        puppet: row.puppet,
        kind: row.kind,
        secrecy: row.secrecy,
        ...(row.startedDate ? { since: row.startedDate } : {}),
        ...(row.loyaltyBand ? { loyalty: row.loyaltyBand } : {}),
        ...(row.fromIntelligence ? { fromIntelligence: true, ...(row.asOf ? { asOf: row.asOf } : {}) } : {}),
      });
    }
  }
  return [...seen.values()];
};
const sameName = (left, right) => Boolean(foldRegionKey(left)) && foldRegionKey(left) === foldRegionKey(right);

const agreementBrief = (agreement) => ({
  id: clean(agreement?.id),
  kind: clean(agreement?.kind || agreement?.type),
  title: clean(agreement?.title || agreement?.name),
  status: clean(agreement?.status),
  parties: [...new Set(stringsIn(agreement?.parties ?? agreement?.participants ?? agreement?.members ?? []))].slice(0, 12),
  ...(agreement?.terms ? { terms: clean(agreement.terms).slice(0, 300) } : {}),
  ...(agreement?.startedDate ? { since: clean(agreement.startedDate) } : {}),
});

const politicalActorLookup = (context, polity) => {
  const requested = clean(polity);
  if (!requested) return { error: "polity is required" };
  const actor = getPoliticalProfile(context.world, requested);
  if (!actor) return { error: `No canonical Political Actor found for "${requested}". Do not invent one.` };

  const actorName = clean(actor.polityKey || actor.name || requested);
  const ownAudience = audienceIncludes(context.audience, actorName) || audienceIncludes(context.audience, requested);
  const level = isSimulationAudience(context.audience) || ownAudience
    ? POLITICAL_KNOWLEDGE_LEVELS.GM
    : POLITICAL_KNOWLEDGE_LEVELS.PUBLIC;
  const view = buildPoliticalKnowledgeView(context.world, actorName, { level });
  if (!view) return { error: `No readable Political Actor state found for "${requested}".` };
  return {
    polity: actorName,
    authority: "read-only evidence; never permission to act for this polity",
    ...view,
  };
};

const normalizedInstitutionRows = (world) => Object.values(normalizeInstitutions(world?.institutions, world).byId || {});

const institutionMemberNames = (institution) => array(institution?.members)
  .map((member) => clean(member?.polity || member?.name || member))
  .filter(Boolean);

const institutionIsVisibleInFull = (context, institution) => (
  isSimulationAudience(context.audience)
  || institutionMemberNames(institution).some((member) => audienceIncludes(context.audience, member))
);

const institutionIdentityBrief = (institution) => ({
  id: clean(institution?.id),
  name: clean(institution?.name),
  shortName: clean(institution?.shortName),
  kind: clean(institution?.kind),
  status: clean(institution?.status),
  memberCount: institutionMemberNames(institution).length,
  purpose: array(institution?.charter?.lifecycle?.purpose).slice(0, 8).map(clean).filter(Boolean),
  geographicScope: array(institution?.charter?.lifecycle?.identity?.geographicScope).slice(0, 8).map(clean).filter(Boolean),
  politicalCharacter: clean(institution?.charter?.lifecycle?.identity?.politicalCharacter).slice(0, 400),
});

const institutionFullBrief = (institution) => {
  const proposalSource = institution?.proposals ?? institution?.agenda ?? institution?.matters;
  const proposals = Array.isArray(proposalSource)
    ? proposalSource
    : Object.values(proposalSource && typeof proposalSource === "object" ? proposalSource : {});
  return {
    ...institutionIdentityBrief(institution),
    foundedDate: clean(institution?.foundedDate),
    members: array(institution?.members).slice(0, 80).map((member) => ({
      polity: clean(member?.polity || member?.name || member),
      status: clean(member?.status || "member"),
      role: clean(member?.role || "member"),
    })).filter((member) => member.polity),
    ...(institution?.charter && typeof institution.charter === "object" ? { charter: institution.charter } : {}),
    activeBusiness: proposals.filter((proposal) => {
      const status = clean(proposal?.status).toLowerCase();
      return !["resolved", "adopted", "rejected", "withdrawn", "closed", "failed", "passed"].includes(status);
    }).slice(0, 20).map((proposal) => ({
      id: clean(proposal?.id),
      title: clean(proposal?.title || proposal?.name),
      summary: clean(proposal?.summary).slice(0, 500),
      status: clean(proposal?.status),
      sponsor: clean(proposal?.sponsor || proposal?.proposer),
      ...(proposal?.votingRule || proposal?.rule ? { votingRule: proposal?.votingRule || proposal?.rule } : {}),
    })),
    pendingLifecycle: Object.values(institution?.lifecycleCases || {}).filter((entry) => ["pending", "negotiating", "pending-approval"].includes(clean(entry?.status).toLowerCase())).slice(0, 24).map((entry) => ({
      id: clean(entry?.id),
      kind: clean(entry?.kind),
      polity: clean(entry?.polity),
      initiatedBy: clean(entry?.initiatedBy),
      requestedStatus: clean(entry?.requestedStatus),
      status: clean(entry?.status),
      proposalId: clean(entry?.proposalId),
      effectiveDate: clean(entry?.effectiveDate),
      reason: clean(entry?.reason).slice(0, 400),
    })),
    membershipHistory: array(institution?.membershipHistory).slice(-24).map((entry) => ({
      action: clean(entry?.action), polity: clean(entry?.polity), actor: clean(entry?.actor), date: clean(entry?.date),
      status: clean(entry?.status), role: clean(entry?.role), reason: clean(entry?.reason).slice(0, 300),
    })),
  };
};

export const executeLookup = (context, name, args = {}) => {
  const a = args && typeof args === "object" ? args : {};
  switch (name) {
    case "list_powers": {
      const query = foldRegionKey(a.query);
      const groups = normalizeGroups(context.world?.groups);
      const power = (label, regions, landless) => ({
        name: label,
        regions,
        ...(context.partRows?.has(label) ? { partsOfRegions: context.partRows.get(label).length } : {}),
        ...(landless ? { landless: true } : {}),
        ...(label === context.player ? { player: true } : {}),
        ...(Object.hasOwn(groups, label) ? { alsoGroup: true } : {}),
      });
      const powers = [
        ...[...context.ownerRows.entries()].map(([label, rows]) => power(label, rows.length, false)),
        // (A power that holds only parts of regions others hold in the records.)
        ...[...(context.partRows?.keys() ?? [])].filter((label) => !context.ownerRows.has(label)).map((label) => power(label, 0, false)),
        ...array(context.landless).map((label) => power(label, 0, true)),
      ]
        .filter((power) => !query || foldRegionKey(power.name).includes(query))
        .sort((x, y) => y.regions - x.regions || x.name.localeCompare(y.name));
      return { count: powers.length, powers: powers.slice(0, 250) };
    }
    case "list_regions": {
      const paged = (rows, brief) => {
        const offset = clampInt(a.offset, 0, Math.max(0, rows.length), 0);
        const limit = clampInt(a.limit, 1, 300, 200);
        const page = rows.slice(offset, offset + limit).map(brief);
        return { total: rows.length, offset, regions: page, ...(offset + limit < rows.length ? { next: offset + limit } : {}) };
      };
      // A group's area, which crosses countries: each region with its owner, the
      // ids a groupOps release names.
      // Groups switched off: list_regions takes no group, and says nothing of one.
      if (!clean(a.owner) && context.groupsOff) return { error: "owner (a power's exact name) is required." };
      if (clean(a.group) && !clean(a.owner)) {
        const { groups, rowsOf } = groupsOnMap(context);
        const group = findGroupKey(groups, a.group);
        if (!group) return { error: `No group named "${clean(a.group)}". Names are exact.`, groups: Object.keys(groups) };
        return { group, ...paged(rowsOf(group), regionBrief) };
      }
      if (!clean(a.owner)) return { error: "owner (a power's exact name) or group (a group's exact name) is required." };
      const owner = context.resolveOwner(a.owner);
      if (!owner) return unknownPower(context, a.owner);
      // A territory the power holds is named beside its regions, since its name
      // is what stands for all of it in an operation (namedAreas.js).
      const territories = context.territoriesOf(owner);
      const territoryOf = new Map(territories.flatMap((territory) => territory.rows.map((row) => [row.id, territory.name])));
      return {
        owner,
        ...paged(context.ownerRows.get(owner) ?? [], (row) => ({ name: row.name, ...(territoryOf.has(row.id) ? { territory: territoryOf.get(row.id) } : {}) })),
        ...(context.partRows?.has(owner) ? {
          partsOf: context.partRows.get(owner).slice(0, 60).map(({ row, percent }) => ({ name: row.name, holder: row.owner, percent })),
          partsNote: "Parts of regions another holds: the region with this power's name is its part (\"region: <name>, country: <power>\").",
        } : {}),
        ...(territories.length ? {
          territories: territories.map((territory) => ({ name: territory.name, regions: territory.rows.length })),
          note: "A territory is written \"country: <its name>\" and means every region of it this power holds.",
        } : {}),
      };
    }
    case "find_region": {
      const query = clean(a.name);
      if (!query) return { error: "name is required" };
      let pool = context.rows;
      let owner = "";
      if (clean(a.owner)) {
        owner = context.resolveOwner(a.owner);
        if (!owner) return unknownPower(context, a.owner);
        pool = context.ownerRows.get(owner) ?? [];
      }
      // By spelling alone (regionMatch.js): the same name, one name's whole
      // words inside the other's ("Kharkiv" in "Kharkiv Oblast" and in
      // "Oblast de Kharkiv"), or a letter or two apart.
      const key = foldRegionKey(query);
      const scored = [];
      for (const row of pool) {
        const names = [row.name, ...row.aliases].map(foldRegionKey);
        let score = 0;
        for (const candidate of names) {
          if (candidate === key) score = Math.max(score, 100);
          else if (key.length >= 4 && candidate.length >= 4 && (containsWords(candidate, key) || containsWords(key, candidate))) score = Math.max(score, 80);
          else if (key.length >= 5 && candidate.length >= 5) {
            const distance = spellingDistance(key, candidate, 2);
            if (distance <= 2) score = Math.max(score, 60 - distance * 10);
          }
        }
        if (score > 0) scored.push({ score, row });
      }
      scored.sort((x, y) => y.score - x.score || x.row.name.localeCompare(y.row.name));
      const unique = matchRegionName(query, pool, { maxFuzzy: owner ? 2 : 1 });
      return {
        query,
        ...(owner ? { owner } : {}),
        ...(unique ? { bestMatch: { ...regionBrief(unique.region), rule: unique.rule } } : {}),
        matches: scored.slice(0, 8).map(({ score, row }) => ({ ...regionBrief(row), confidence: score })),
        ...(scored.length === 0 ? { hint: "No region has a name like that. Try list_regions on the owner, or find_city if you know a city there." } : {}),
      };
    }
    case "region_info": {
      const { row, error: unknownRegion } = regionOfRef(context, a.region ?? a.regionId ?? a.name, a.owner);
      if (!row) return { error: unknownRegion };
      // Held in parts (runtime/dividedRegions.js): each holder's share, in whole percentages.
      const division = divisionOf(context.world ?? {}, row.id, clean(context.world?.groupAreas?.[row.id]) || row.owner);
      return {
        ...regionBrief(row),
        ...(division ? { heldInParts: division.parts.map((part) => `${part.name} ${part.percent}%`).join(", ") } : {}),
        sovereign: row.sovereign || row.owner || "unowned",
        claimants: array(context.claimants[row.id]).map(clean).filter(Boolean),
        ...groupOf(context, row.id),
        cities: context.citiesInRegion(row).slice(0, 12).map((city) => ({ name: city.name, population: city.population, ...(city.capital ? { capital: city.capital } : {}) })),
        neighbours: context.neighboursOf(row).slice(0, 24).map(regionBrief),
      };
    }
    case "find_city": {
      const key = foldRegionKey(a.name);
      if (!key) return { error: "name is required" };
      // The same name, or one a letter off (spellingDistance: whole names, or one
      // word of either), by spelling alone.
      const near = (folded) => folded === key || (key.length >= 5 && spellingDistance(key, folded, 1) <= 1);
      const hits = context.cityRows
        .filter((city) => near(foldRegionKey(city.name)) || city.aliases.some((alias) => near(foldRegionKey(alias))))
        .slice(0, 8)
        .map((city) => {
          const placed = context.placeCity(city);
          const row = placed?.row;
          return {
            city: city.name,
            population: city.population,
            ...(row ? { region: row.name, owner: row.owner || "unowned" } : { region: null }),
            ...(placed?.approximate ? { approximate: true, note: "nearest region by centroid; the map carries no polygon for this city" } : {}),
          };
        });
      return { query: clean(a.name), matches: hits, ...(hits.length === 0 ? { hint: "No city by that name on this map." } : {}) };
    }
    case "power_info": {
      const owner = context.resolveOwner(a.name);
      if (!owner) return unknownPower(context, a.name);
      const record = context.polities[owner] ?? Object.values(context.polities).find((entry) => clean(entry?.name) === owner) ?? {};
      const world = context.world ?? {};
      const held = context.ownerRows.get(owner) ?? [];
      // The wars it is a side of and the relations it is a party to, by those
      // fields, never by a string of the record (its title, its summary).
      const wars = array(world.wars).filter((war) => {
        const { sideA, sideB } = warSides(war);
        return namesPower(context, [...sideA, ...sideB], owner);
      }).map(warBrief);
      const relations = array(world.relations)
        .filter((relation) => namesPower(context, [relation?.a, relation?.b], owner))
        .slice(0, 24)
        .map((relation) => ({ ...(relation && typeof relation === "object" ? relation : { value: relation }) }));
      const claimsBy = []; const claimsAgainst = [];
      for (const [regionId, names] of Object.entries(context.claimants)) {
        const row = context.byId.get(regionId);
        if (!row) continue;
        if (array(names).some((claimant) => clean(claimant) === owner)) claimsBy.push(regionBrief(row));
        if (row.owner === owner && array(names).length) claimsAgainst.push({ ...regionBrief(row), claimants: array(names).map(clean) });
      }
      return {
        name: owner,
        regions: held.length,
        ...(context.partRows?.has(owner) ? { partsOf: context.partRows.get(owner).slice(0, 30).map(({ row, percent }) => `${row.name} ${percent}%`).join(", ") } : {}),
        ...(record?.note ? { description: clean(record.note).slice(0, 600) } : {}),
        ...(array(record?.tags).length ? { tags: array(record.tags).map(clean) } : {}),
        ...(Number.isFinite(Number(world.internationalReputation?.[owner])) ? { reputation: Number(world.internationalReputation[owner]) } : {}),
        ...(Number.isFinite(Number(world.intelligence?.[owner])) ? { intelligence: Number(world.intelligence[owner]) } : {}),
        wars,
        relations,
        claimsAsserted: claimsBy.slice(0, 20),
        claimsAgainstIt: claimsAgainst.slice(0, 20),
        units: context.units.filter((unit) => clean(unit?.ownerCode) === owner).length,
        ...(world.countryStats?.[owner] ? { stats: world.countryStats[owner], militaryPower: militaryPower(world,owner), militaryPowerUnit: "equivalent thousands of ordinary soldiers; null means not assessed" } : {}),
        subordinations: subordinationsFor(context, (row) => sameName(row?.overlord, owner) || sameName(row?.puppet, owner)),
      };
    }
    case "recent_events": {
      const limit = clampInt(a.limit, 1, 40, 12);
      const about = clean(a.about);
      const filtered = about ? context.events.filter((event) => eventIsAbout(context, event, about)) : context.events;
      return { total: filtered.length, events: filtered.slice(-limit).map((event) => eventBrief(event, context.regionRef)) };
    }
    case "war_ledger": {
      const world = context.world ?? {};
      return {
        wars: array(world.wars).map(warBrief),
        agreements: array(world.agreements).slice(0, 40).map(agreementBrief),
      };
    }
    case "chat_history": {
      const owner = context.resolveOwner(a.with);
      if (!owner) return unknownPower(context, a.with);
      const limit = clampInt(a.limit, 1, 40, 12);
      const audience = context.audience ?? SIMULATION_AUDIENCE;
      // Only a conversation the asker was in. A chat it was not party to is
      // answered exactly as one that does not exist: saying "you may not read
      // that" would itself tell a government that the player is talking to
      // someone, and to whom.
      // Every thread with that power, the live ones first and then the latest
      // word: the save keeps them newest-created first, and a closed thread, an
      // institution's table or a later multilateral one must not stand in for
      // the negotiation that matters. chatId reads one of them.
      const threads = context.chats
        .map((entry, order) => ({ entry, order, last: lastChatDay(entry) }))
        .filter(({ entry }) => array(entry?.countries).some((country) => clean(country?.name) === owner)
          && audienceSeesChat(audience, entry, { player: context.player }))
        .sort((x, y) => chatIsClosed(x.entry) - chatIsClosed(y.entry)
          || (y.last ?? -Infinity) - (x.last ?? -Infinity)
          || x.order - y.order)
        .map(({ entry }) => entry);
      if (!threads.length) return { with: owner, messages: [], hint: "No conversation with this power yet." };
      const wanted = clean(a.chatId);
      const chat = wanted ? threads.find((entry) => clean(entry?.id) === wanted) : threads[0];
      const listed = threads.slice(0, 12).map(chatThreadBrief);
      if (!chat) return { with: owner, threads: listed, messages: [], hint: `No thread "${wanted}" with this power. Use an id from threads.` };
      // A government's words a player's own device wrote, in a shared game, say so (promptContext.js).
      const messages = array(chat.messages).slice(-limit).map((message) => ({
        from: clean(message?.speaker || message?.role || message?.from),
        date: clean(message?.gameDate || message?.date || message?.time),
        text: clean(message?.text || message?.content).slice(0, 600),
        ...(clean(message?.writtenBy) ? { note: `${clean(message.writtenBy)}'s player's own AI wrote these words: they bind ${clean(message?.speaker || message?.from)} to nothing until a round says so.` } : {}),
      }));
      return {
        with: owner,
        chatId: clean(chat.id),
        title: clean(chat.title),
        messages,
        ...(threads.length > 1 ? { threads: listed } : {}),
      };
    }
    case "list_units": {
      let units = context.units;
      if (clean(a.owner)) {
        const owner = context.resolveOwner(a.owner);
        if (!owner) return unknownPower(context, a.owner);
        units = units.filter((unit) => clean(unit?.ownerCode) === owner);
      }
      return {
        count: units.length,
        units: units.slice(0, 120).map((unit) => ({
          name: clean(unit?.name), type: clean(unit?.type), owner: clean(unit?.ownerCode),
          strength: Number(unit?.strength) || 0, posture: clean(unit?.posture),
          ...(context.byId.get(clean(unit?.regionId)) ? { region: context.byId.get(clean(unit.regionId)).name } : {}),
          ...(Number.isFinite(Number(unit?.lng)) ? { lng: Number(unit.lng), lat: Number(unit.lat) } : {}),
        })),
      };
    }
    case "contested_regions": {
      const rows = [];
      for (const row of context.rows) {
        const claimants = array(context.claimants[row.id]).map(clean).filter(Boolean);
        const sovereign = row.sovereign || row.owner;
        if (!claimants.length && foldRegionKey(sovereign) === foldRegionKey(row.owner)) continue;
        rows.push({ ...regionBrief(row), sovereign: sovereign || "unowned", ...(claimants.length ? { claimants } : {}) });
      }
      return { count: rows.length, regions: rows.slice(0, 120) };
    }
    case "list_projects": {
      const world = context.world ?? {};
      let owner = "";
      if (clean(a.owner)) {
        owner = context.resolveOwner(a.owner);
        if (!owner) return unknownPower(context, a.owner);
      }
      const status = clean(a.status).toLowerCase() || "open";
      const audience = context.audience ?? SIMULATION_AUDIENCE;
      const projects = array(world.projects)
        .filter((project) => !owner || foldRegionKey(project?.ownerCode || project?.owner) === foldRegionKey(owner))
        .filter((project) => status === "all" || (status === "closed" ? !projectIsOpen(project) : projectIsOpen(project)))
        // A programme's secrecy is a fact about who knows of it. The narrator and
        // the owner see every entry whole; anyone else sees a public one whole, a
        // restricted one only as the fact that it exists, and a covert one not at
        // all. A blank ownerCode is the player's (world-state.md).
        .map((project) => projectAsSeenBy(audience, project, context.player))
        .filter(Boolean);
      return { ...(owner ? { owner } : {}), status, count: projects.length, projects: projects.slice(0, 60).map((project) => projectBrief(project, context.regionRef)) };
    }
    case "relations_between": {
      const first = context.resolveOwner(a.a);
      if (!first) return unknownPower(context, a.a);
      const second = context.resolveOwner(a.b);
      if (!second) return unknownPower(context, a.b);
      const world = context.world ?? {};
      const pair = new Set([foldRegionKey(first), foldRegionKey(second)]);
      const relation = array(world.relations).find((entry) => entry && pair.has(foldRegionKey(entry.a)) && pair.has(foldRegionKey(entry.b)) && pair.size === 2);
      const agreements = array(world.agreements).filter((agreement) => {
        const parties = stringsIn(agreement?.parties ?? agreement?.participants ?? agreement?.members ?? []).map(foldRegionKey);
        return parties.includes(foldRegionKey(first)) && parties.includes(foldRegionKey(second));
      });
      const wars = array(world.wars).filter((war) => warBetween(war, first, second));
      return {
        a: first,
        b: second,
        relation: relation
          ? { score: Number(relation.score) || 0, status: clean(relation.status), summary: clean(relation.summary).slice(0, 400), lastUpdatedDate: clean(relation.lastUpdatedDate) }
          : null,
        ...(relation ? {} : { hint: "No relation is recorded between these two powers; treat them as neutral unless a war or agreement below says otherwise." }),
        agreements: agreements.slice(0, 12).map(agreementBrief),
        wars: wars.map(warBrief),
        atWar: wars.some((war) => clean(war?.status).toLowerCase() !== "ended"),
        subordinations: subordinationsFor(context, (row) => (sameName(row?.overlord, first) && sameName(row?.puppet, second))
          || (sameName(row?.overlord, second) && sameName(row?.puppet, first))),
      };
    }
    case "storylines": {
      const world = context.world ?? {};
      let participant = "";
      if (clean(a.participant)) {
        participant = context.resolveOwner(a.participant);
        if (!participant) return unknownPower(context, a.participant);
      }
      const status = clean(a.status).toLowerCase();
      const list = array(world.storylines)
        .filter((storyline) => !participant || array(storyline?.participants).some((name) => foldRegionKey(name) === foldRegionKey(participant)))
        .filter((storyline) => !status || clean(storyline?.status).toLowerCase() === status);
      return { ...(participant ? { participant } : {}), count: list.length, storylines: list.slice(0, 40).map(storylineBrief) };
    }
    case "region_history": {
      const { row, error: unknownRegion } = regionOfRef(context, a.region ?? a.regionId ?? a.name, a.owner);
      if (!row) return { error: unknownRegion };
      const keys = new Set([foldRegionKey(row.id), foldRegionKey(row.name), ...row.aliases.map(foldRegionKey)]);
      const matches = (entry) => keys.has(foldRegionKey(entry?.regionId)) || keys.has(foldRegionKey(entry?.regionName));
      const changes = [];
      for (const event of context.events) {
        const impacts = event?.impacts ?? {};
        for (const transfer of array(impacts.regionTransfers)) {
          if (matches(transfer)) changes.push({ date: clean(event.date), event: clean(event.title), change: `transfer${transfer.fromCode ? ` from ${transfer.fromCode}` : ""} to ${transfer.toCode}` });
        }
        for (const op of array(impacts.regionControlOps)) {
          if (matches(op)) changes.push({ date: clean(event.date), event: clean(event.title), change: `${clean(op.op) || "control"}${op.toCode ? ` -> ${op.toCode}` : ""}${op.actorCode ? ` by ${op.actorCode}` : ""}` });
        }
        for (const claim of array(impacts.regionClaims)) {
          if (matches(claim)) changes.push({ date: clean(event.date), event: clean(event.title), change: `${claim.drop ? "claim dropped" : "claim"} by ${claim.claimantCode}` });
        }
      }
      return { ...regionBrief(row), sovereign: row.sovereign || row.owner || "unowned", changes: changes.slice(-40), ...(changes.length === 0 ? { hint: "No recorded change of hands in this campaign." } : {}) };
    }
    case "path_between": {
      const { row: from, error: unknownStart } = regionOfRef(context, a.fromRegion ?? a.fromRegionId ?? a.from);
      const { row: to, error: unknownEnd } = regionOfRef(context, a.toRegion ?? a.toRegionId ?? a.to);
      if (!from) return { error: unknownStart };
      if (!to) return { error: unknownEnd };
      const maxSteps = clampInt(a.maxSteps, 1, 40, 12);
      if (from === to) return { steps: 0, path: [regionBrief(from)] };
      const previous = new Map([[from.id, null]]);
      let frontier = [from];
      let found = null;
      for (let depth = 0; depth < maxSteps && frontier.length && !found; depth += 1) {
        const next = [];
        for (const row of frontier) {
          for (const neighbour of context.neighboursOf(row)) {
            if (previous.has(neighbour.id)) continue;
            previous.set(neighbour.id, row);
            if (neighbour === to) { found = neighbour; break; }
            next.push(neighbour);
          }
          if (found) break;
        }
        frontier = next;
      }
      if (!found) {
        return { error: `No chain of neighbouring regions within ${maxSteps} steps (the regions may be separated by sea, or the map declares no adjacency for one of them).` };
      }
      const path = [];
      for (let row = found; row; row = previous.get(row.id)) path.unshift(regionBrief(row));
      const crossed = [...new Set(path.slice(1, -1).map((entry) => entry.owner))];
      return { steps: path.length - 1, path, ...(crossed.length ? { crosses: crossed } : {}) };
    }
    case "spy_network": {
      const world = context.world ?? {};
      const audience = context.audience ?? SIMULATION_AUDIENCE;
      // The narrator sees every agent. Anyone else sees its own people — a turned
      // or discovered one still reading as active, because that is what its
      // service believes — and only the foreign agents it has actually caught
      // (audience.js spyAsSeenBy).
      const spies = (isSimulationAudience(audience)
        ? array(world.spies)
        : array(world.spies).map((spy) => spyAsSeenBy(audience, spy)).filter(Boolean))
        .map((spy) => (spy?.identified === false ? { ...spy, owner: "" } : spy));
      if (clean(a.owner)) {
        const owner = context.resolveOwner(a.owner);
        if (!owner) return unknownPower(context, a.owner);
        const key = foldRegionKey(owner);
        return {
          owner,
          agentsAbroad: spies.filter((spy) => foldRegionKey(spy?.owner) === key).map(spyBrief),
          foreignAgentsAtHome: spies.filter((spy) => foldRegionKey(spy?.target) === key).map(spyBrief),
        };
      }
      return { count: spies.length, agents: spies.slice(0, 120).map(spyBrief) };
    }
    case "list_cities": {
      let owner = "";
      if (clean(a.owner)) {
        owner = context.resolveOwner(a.owner);
        if (!owner) return unknownPower(context, a.owner);
      }
      const limit = clampInt(a.limit, 1, 200, 40);
      const capitalsOnly = a.capitalsOnly === true;
      const placed = context.cityRows
        .filter((city) => !capitalsOnly || city.capital)
        .map((city) => ({ city, row: context.regionOfCity(city) }))
        .filter(({ row }) => !owner || (row && row.owner === owner))
        .sort((x, y) => y.city.population - x.city.population);
      return {
        ...(owner ? { owner } : {}),
        count: placed.length,
        cities: placed.slice(0, limit).map(({ city, row }) => ({
          name: city.name,
          population: city.population,
          ...(city.capital ? { capital: city.capital } : {}),
          ...(row ? { region: row.name, owner: row.owner || "unowned" } : { region: null }),
        })),
      };
    }
    case "border_between": {
      const first = context.resolveOwner(a.a);
      if (!first) return unknownPower(context, a.a);
      const second = context.resolveOwner(a.b);
      if (!second) return unknownPower(context, a.b);
      if (first === second) return { error: "Name two different powers." };
      const limit = clampInt(a.limit, 1, 120, 40);
      const pairs = [];
      for (const row of context.ownerRows.get(first) ?? []) {
        for (const neighbour of context.neighboursOf(row)) {
          if (neighbour.owner !== second) continue;
          pairs.push({ [first]: row.name, [second]: neighbour.name });
        }
      }
      return {
        a: first, b: second, count: pairs.length, pairs: pairs.slice(0, limit),
        ...(pairs.length === 0 ? { hint: "No region of one touches a region of the other: they share no land border on this map (or the map declares no adjacency there)." } : {}),
      };
    }
    case "map_around": {
      const { row: centre, error: unknownCentre } = regionOfRef(context, a.region ?? a.regionId ?? a.name);
      if (!centre) return { error: unknownCentre };
      const steps = clampInt(a.steps, 1, 3, 1);
      const distance = new Map([[centre.id, 0]]);
      let frontier = [centre];
      for (let depth = 1; depth <= steps && frontier.length; depth += 1) {
        const next = [];
        for (const row of frontier) {
          for (const neighbour of context.neighboursOf(row)) {
            if (distance.has(neighbour.id)) continue;
            distance.set(neighbour.id, depth);
            next.push(neighbour);
          }
        }
        frontier = next;
      }
      const byOwner = {};
      for (const [id, depth] of distance) {
        const row = context.byId.get(id);
        const owner = row.owner || "unowned";
        const group = clean(context.world?.groupAreas?.[row.id]);
        (byOwner[owner] ??= []).push({
          name: row.name, steps: depth,
          ...(row.sovereign && row.sovereign !== row.owner ? { sovereign: row.sovereign } : {}),
          ...(group && context.world?.groups?.[group] ? { controlledByGroup: group } : {}),
        });
      }
      for (const list of Object.values(byOwner)) list.sort((x, y) => x.steps - y.steps || x.name.localeCompare(y.name));
      return { centre: regionBrief(centre), steps, regions: distance.size, byOwner };
    }
    case "political_actor":
      return politicalActorLookup(context, a.polity);
    case "list_institutions": {
      const member = clean(a.member);
      const rows = normalizedInstitutionRows(context.world).filter((institution) => (
        !member || institutionMemberNames(institution).some((name) => foldRegionKey(name) === foldRegionKey(member))
      ));
      return {
        count: rows.length,
        institutions: rows.slice(0, 80).map(institutionIdentityBrief),
      };
    }
    case "institution_info": {
      const token = foldRegionKey(a.institution);
      if (!token) return { error: "institution is required" };
      const institution = normalizedInstitutionRows(context.world).find((entry) => (
        [entry?.id, entry?.name, entry?.shortName].some((value) => foldRegionKey(value) === token)
      ));
      if (!institution) return { error: `No canonical institution matches "${clean(a.institution)}".` };
      if (!institutionIsVisibleInFull(context, institution)) {
        return {
          ...institutionIdentityBrief(institution),
          members: institutionMemberNames(institution),
          note: "Formal business is not exposed to this audience because it is not a member of this institution.",
        };
      }
      return {
        ...institutionFullBrief(institution),
        authority: "read-only canonical governance evidence; membership is not consent and this lookup cannot cast votes or decide outcomes",
      };
    }
    case "list_groups": {
      const { groups, rowsOf } = groupsOnMap(context);
      const country = clean(a.country) ? context.resolveOwner(a.country) || clean(a.country) : "";
      let budget = LIST_GROUPS_REGION_BUDGET;
      const listed = [];
      for (const groupName of Object.keys(groups)) {
        const rows = rowsOf(groupName);
        if (country && !rows.some((row) => (row.owner || "unowned") === country)) continue;
        const limit = Math.min(LIST_GROUP_REGIONS, budget);
        budget -= Math.min(rows.length, limit);
        listed.push(groupInFull(groupName, groups[groupName], rows, limit));
      }
      if (!listed.length) {
        return { groups: [], note: country ? `No group controls any region of ${country}.` : "There are no groups on the map." };
      }
      return {
        groups: listed,
        ...(listed.some((group) => group.moreRegions)
          ? { note: "Some region lists were cut short (moreRegions). group_info lists one group's regions at greater length." }
          : {}),
      };
    }
    case "group_info": {
      const { groups, rowsOf } = groupsOnMap(context);
      const groupName = findGroupKey(groups, a.name);
      if (!groupName) {
        return { error: `No group named "${clean(a.name)}". Names are exact.`, groups: Object.keys(groups) };
      }
      return groupInFull(groupName, groups[groupName], rowsOf(groupName), GROUP_INFO_REGIONS);
    }
    default:
      return { error: `Unknown lookup "${clean(name)}". Available: ${[...LOOKUP_TOOL_NAMES, ...GROUP_LOOKUP_TOOL_NAMES].join(", ")}.` };
  }
};

export const isLookupToolName = (name) => LOOKUP_TOOL_NAMES.includes(clean(name));

// ---------------------------------------------------------------------------
// similar_events: past events found by meaning, on the player's device
// (relatedEventsSearch.js). Not among LOOKUP_TOOLS: it is offered only once
// the model that ships with the game has loaded this session, so a task adds it
// with withSimilarEvents. Its answer is computed
// outside the context the other lookups read (a vector search, asynchronous).
export const SIMILAR_EVENTS_FUNCTION = "similar_events";
export const SIMILAR_EVENTS_TOOL = Object.freeze({
  name: SIMILAR_EVENTS_FUNCTION,
  description:
    "Past events of this campaign closest in meaning to a description, from the whole timeline (events folded into the "
    + "history included): date, title and a one-line summary, closest first. Use it to find an earlier war, treaty, crisis "
    + "or decision this turn continues, when you know what happened but not when.",
  schema: object("What to look for.", {
    query: text("What the events were about, in a sentence: who, what, where."),
    limit: integer("How many events (default 6, max 12)."),
  }, ["query"]),
});

// `lookups` with similar_events added, answered by `search(args)`; unchanged
// when there is no search (the model not loaded).
export const withSimilarEvents = (lookups, search) => {
  if (!lookups || typeof search !== "function") return lookups;
  const execute = lookups.execute;
  return {
    ...lookups,
    tools: [...(Array.isArray(lookups.tools) ? lookups.tools : []), SIMILAR_EVENTS_TOOL],
    execute: async (name, args) => (clean(name) === SIMILAR_EVENTS_FUNCTION ? search(args ?? {}) : execute(name, args)),
  };
};

// ---------------------------------------------------------------------------
// past_talks: the older conversations kept on file (chatArchive.js), found by
// meaning on the player's device (relatedEventsSearch.js pastTalksSearch).
// Offered as similar_events is, once the model has loaded this session, and
// only while some chat is kept on file. chat_history still reads any thread
// whole, these among them.
export const PAST_TALKS_FUNCTION = "past_talks";
export const PAST_TALKS_TOOL = Object.freeze({
  name: PAST_TALKS_FUNCTION,
  description:
    "The player's older diplomatic conversations kept on file (not used for over a game year), searched by meaning: "
    + "the passages closest to a description, with who they were with and when. Use it to find what was once agreed, "
    + "promised, threatened or refused with a power, when the prompt only counts those conversations.",
  schema: object("What to look for.", {
    query: text("What the talks were about, in a sentence: who, what."),
    with: text("Optional: only the talks with this power (its exact name)."),
    limit: integer("How many passages (default 4, max 8)."),
  }, ["query"]),
});

// `lookups` with past_talks added, answered by `search(args)`; unchanged when
// there is no search (the model not loaded, no chat kept on file).
export const withPastTalks = (lookups, search) => {
  if (!lookups || typeof search !== "function") return lookups;
  const execute = lookups.execute;
  return {
    ...lookups,
    tools: [...(Array.isArray(lookups.tools) ? lookups.tools : []), PAST_TALKS_TOOL],
    execute: async (name, args) => (clean(name) === PAST_TALKS_FUNCTION ? search(args ?? {}) : execute(name, args)),
  };
};
