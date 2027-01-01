/*! Open Historia — Rostra's comments: the task and its request, tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run: node --test src/Game/AI/rostraCommentsTask.test.js
//
// The comments under a post are ONE request, made the first time its comments
// are opened (runtime/rostraComments.js has the rules, rostraComments.test.js
// pins them). What is pinned here: the contract the model is sent (no bound a
// provider refuses) and what it accepts; that the task is registered where
// every task is; and, read as source like socialPostsSkip.test.js (gameplay.js
// cannot be imported without the whole app), that the request waits for the
// simulation to go idle, is made once, and writes in the save's own queue.

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

import { GAMEPLAY_SCHEMAS, getGameplayTool, validateGameplayPayload } from "./gameplaySchemas.js";
import { toGeminiSchema } from "./geminiSchema.js";
import { resolveContextProfileKey, CONTEXT_PROFILE_KEYS } from "./contextDiagnostics.js";
import { TASKS_WITHOUT_DIFFICULTY } from "../../runtime/difficulty.js";

const read = (relative) => fs.readFileSync(new URL(relative, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const gameplay = read("./gameplay.js");
const prompts = JSON.parse(read("./defaultPrompts.json"));

const body = (source, start) => {
  const from = source.indexOf(start);
  assert.notEqual(from, -1, `${start} not found`);
  const ends = ["\nexport const ", "\nconst "]
    .map((marker) => source.indexOf(marker, from + start.length))
    .filter((index) => index > from);
  return source.slice(from, ends.length ? Math.min(...ends) : undefined)
    // Whole-line comments aside, so a comment naming a call never counts as one.
    .split("\n").filter((line) => !/^\s*\/\//.test(line)).join("\n");
};

const hasBound = (schema) => {
  if (!schema || typeof schema !== "object") return false;
  if (schema.type === "array" && ("maxItems" in schema || "minItems" in schema)) return true;
  return Object.values(schema).some((value) => (typeof value === "object" ? hasBound(value) : false));
};

test("the comments' contract: a flat list with no bound a provider refuses, author and text required", () => {
  const schema = GAMEPLAY_SCHEMAS.rostraComments;
  const tool = getGameplayTool("rostraComments");
  assert.equal(tool.name, "submit_rostra_comments");
  const items = schema.properties.comments.items;
  assert.deepEqual(Object.keys(items.properties), ["author", "role", "country", "text", "likes"]);
  assert.deepEqual(items.required, ["author", "text"]);
  assert.equal(hasBound(schema), false);
  assert.doesNotThrow(() => toGeminiSchema(tool.schema));
  assert.equal(validateGameplayPayload("rostraComments", { comments: [{ author: "Rui Costa", text: "Well said.", likes: 12 }] }).valid, true);
  assert.equal(validateGameplayPayload("rostraComments", { comments: [{ author: "Rui Costa", text: "Bare." }] }).valid, true);
  assert.equal(validateGameplayPayload("rostraComments", { comments: [{ text: "Nobody." }] }).valid, false);
});

test("the task is registered where every task is", () => {
  const template = prompts.tasks.rostraComments;
  assert.equal(typeof template, "string");
  for (const variable of ["${rostraCommentsPost}", "${rostraCommentsLanguage}", "${ALL_EVENTS_WITH_CONSOLIDATION}"]) {
    assert.ok(template.includes(variable), variable);
  }
  assert.match(read("./gameplayPrompts.js"), /key: "rostraComments"/);
  assert.match(read("./providerConfig.js"), /key: "rostraComments"/);
  assert.equal(resolveContextProfileKey("rostraComments"), CONTEXT_PROFILE_KEYS.WORLD_SIMULATION);
  assert.equal(TASKS_WITHOUT_DIFFICULTY.has("rostraComments"), true);
  assert.match(read("./gameplayLazy.js"), /export const generateRostraComments = /);
});

test("one request per post: it waits for the simulation to go idle, asks once, and writes in the save's queue", () => {
  const code = body(gameplay, "export const generateRostraComments = ");
  const waits = [...code.matchAll(/await waitForSimulationIdle\(/g)].map((match) => match.index);
  const readsWorld = code.indexOf("readGameStateBundle(");
  const asks = [...code.matchAll(/runJsonTask\("rostraComments"/g)].map((match) => match.index);
  const writes = code.indexOf("mutateWorldState(");
  assert.equal(asks.length, 1, "one request");
  assert.equal(/callAI\w*\(/.test(code), false, "and no other");
  assert.ok(waits.length >= 2, "waits before reading and before writing");
  assert.ok(waits[0] < readsWorld, "idle before the world is read");
  assert.ok(waits.some((at) => at > asks[0] && at < writes), "idle again before the write");
  // A post that already has comments asks nothing; the write never replaces them.
  assert.ok(code.indexOf("if (hasComments(post)) return") < asks[0]);
  assert.match(code, /isSimulationBusy\(\) \|\| leftCampaign\(campaign\)/);
  assert.match(code, /withPostComments\(/);
});

test("the screen asks through the one guard, only when opened, and never in a shared game", () => {
  const screen = read("../GameUI/rostraComments.jsx");
  assert.match(screen, /const postId = post\?\.id;/);
  assert.match(screen, /const key = commentsFlightKey\(gameIdNow\(\), postId\);/);
  assert.match(screen, /commentsFlights\s*\.run\(key, \(\) => generateRostraComments\(\{ postId \}\)\)/);
  assert.equal([...screen.matchAll(/generateRostraComments\(/g)].length, 1);
  assert.match(screen, /if \(!postId \|\| shared\) return;/);
  assert.match(screen, /if \(!written && !commentsFlights\.pending\(key\)\) ask\(\);/);
  assert.equal(/useEffect\([^)]*ask\(/s.test(screen), false, "nothing asks by itself");
  assert.match(screen, /className="oh-working-ring"/);
});
