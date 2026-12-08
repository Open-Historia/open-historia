import test from "node:test";
import assert from "node:assert/strict";
import {
  FEATURE_DEFINITIONS,
  featureDefaults,
  idleDiplomacyChancePerMinute,
  isFeatureEnabled,
  normalizeFeatureOverrides,
  normalizeFeatureSettings,
  playerFocusOf,
  resolveFeatures,
  withFeatureOverride,
  worldDirectionOf,
  normalizeScriptedEvents,
} from "./gameFeatures.js";

// A feature this file is not about, at its defaults: a complete configuration
// carries every feature, so the exact-object checks below spread it in.
const worldDirection = featureDefaults().worldDirection;
const playerFocus = featureDefaults().playerFocus;
const groups = featureDefaults().groups;
const fronts = featureDefaults().fronts;
const pregameHistory = featureDefaults().pregameHistory;
const socialMedia = featureDefaults().socialMedia;

test("the defaults switch every feature on with its settings at their defaults", () => {
  const defaults = featureDefaults();
  for (const definition of FEATURE_DEFINITIONS) {
    assert.equal(defaults[definition.key].enabled, true, definition.key);
    for (const setting of definition.settings) {
      assert.equal(defaults[definition.key][setting.key], setting.defaultValue, `${definition.key}.${setting.key}`);
    }
  }
  assert.equal(defaults.idleDiplomacy.averageMinutes, 8);
});

test("a scenario's configuration is made complete, with malformed values replaced", () => {
  const settings = normalizeFeatureSettings({
    espionage: { enabled: "off" },
    idleDiplomacy: { enabled: true, averageMinutes: "not a number" },
    unknownFeature: { enabled: false },
  });
  assert.deepEqual(settings, {
    espionage: { enabled: false },
    idleDiplomacy: { enabled: true, averageMinutes: 8 },
    groups,
    fronts,
    socialMedia,
    pregameHistory,
    worldDirection,
    playerFocus,
  });
  // The boolean shorthand and clamping to the setting's range.
  assert.deepEqual(normalizeFeatureSettings({ espionage: false, idleDiplomacy: { averageMinutes: 100000 } }), {
    espionage: { enabled: false },
    idleDiplomacy: { enabled: true, averageMinutes: 720 },
    groups,
    fronts,
    socialMedia,
    pregameHistory,
    worldDirection,
    playerFocus,
  });
  assert.deepEqual(normalizeFeatureSettings("garbage"), featureDefaults());
});

test("pre-game history is on by default, scenario-controlled, and game-overridable", () => {
  const definition = FEATURE_DEFINITIONS.find((entry) => entry.key === "pregameHistory");
  assert.ok(definition, "the Features editor cannot expose pre-game history without a feature definition");
  assert.equal(definition.label, "Pre-game history");
  assert.deepEqual(definition.settings, []);
  assert.equal(featureDefaults().pregameHistory.enabled, true, "existing scenarios keep current behaviour");
  assert.equal(resolveFeatures({ pregameHistory: false }, {}).pregameHistory.enabled, false);
  assert.equal(
    resolveFeatures({ pregameHistory: false }, { pregameHistory: true }).pregameHistory.enabled,
    true,
    "a game can deliberately override its scenario like every other toggleable feature",
  );
});

test("a game's overrides keep only what it set", () => {
  assert.deepEqual(normalizeFeatureOverrides({ espionage: { enabled: false } }), { espionage: { enabled: false } });
  assert.deepEqual(normalizeFeatureOverrides({ idleDiplomacy: { averageMinutes: 30 } }), { idleDiplomacy: { averageMinutes: 30 } });
  assert.deepEqual(normalizeFeatureOverrides({ idleDiplomacy: { enabled: "maybe", averageMinutes: "" } }), {});
  assert.deepEqual(normalizeFeatureOverrides({ espionage: true, nonsense: { enabled: false } }), { espionage: { enabled: true } });
  assert.deepEqual(normalizeFeatureOverrides(null), {});
});

test("a game follows its scenario except where it overrides it", () => {
  const scenario = { espionage: { enabled: false }, idleDiplomacy: { enabled: true, averageMinutes: 20 } };
  assert.deepEqual(resolveFeatures(scenario, {}), normalizeFeatureSettings(scenario));
  const resolved = resolveFeatures(scenario, { espionage: { enabled: true }, idleDiplomacy: { averageMinutes: 5 } });
  assert.equal(resolved.espionage.enabled, true);
  assert.equal(resolved.idleDiplomacy.enabled, true);
  assert.equal(resolved.idleDiplomacy.averageMinutes, 5);
  // A scenario edited later reaches a game that never overrode that field.
  const later = resolveFeatures({ ...scenario, idleDiplomacy: { enabled: false, averageMinutes: 20 } }, { idleDiplomacy: { averageMinutes: 5 } });
  assert.equal(later.idleDiplomacy.enabled, false);
  assert.equal(later.idleDiplomacy.averageMinutes, 5);
});

test("isFeatureEnabled and the idle diplomacy chance read the resolved configuration", () => {
  const resolved = resolveFeatures({ idleDiplomacy: { averageMinutes: 4 } }, {});
  assert.equal(isFeatureEnabled(resolved, "espionage"), true);
  assert.equal(isFeatureEnabled(resolveFeatures({ espionage: false }, {}), "espionage"), false);
  assert.equal(isFeatureEnabled(resolved, "featureNobodyDefined"), true);
  assert.equal(idleDiplomacyChancePerMinute(resolved), 0.25);
  assert.equal(idleDiplomacyChancePerMinute(resolveFeatures({ idleDiplomacy: false }, {})), 0);
  assert.equal(idleDiplomacyChancePerMinute(null), 0);
});

// Groups ship on; a scenario switches them off for every game made from it, and
// a game may switch them back for itself.
test("groups are a feature a scenario can switch off and a game can switch back on", () => {
  assert.deepEqual(featureDefaults().groups, { enabled: true });
  assert.equal(FEATURE_DEFINITIONS.find((definition) => definition.key === "groups")?.toggleable, undefined, "it has an on/off switch");
  const scenario = { groups: false };
  assert.equal(isFeatureEnabled(resolveFeatures(scenario, {}), "groups"), false);
  assert.equal(isFeatureEnabled(resolveFeatures(scenario, { groups: { enabled: true } }), "groups"), true);
  assert.deepEqual(normalizeFeatureOverrides({ groups: { enabled: false } }), { groups: { enabled: false } });
});

// Puppet states were a feature a scenario could switch off until 2026-10-05.
// A scenario, a game or an imported bundle saved before then may still carry
// the key, off included: it is dropped like any feature this build does not
// define, so the game plays with puppet states on.
test("an older save's puppetStates setting is dropped from a scenario and from a game", () => {
  const scenario = normalizeFeatureSettings({ espionage: false, puppetStates: { enabled: false } });
  assert.deepEqual(scenario, { ...featureDefaults(), espionage: { enabled: false } });
  assert.equal("puppetStates" in scenario, false);
  assert.deepEqual(normalizeFeatureOverrides({ espionage: { enabled: true }, puppetStates: { enabled: false } }), { espionage: { enabled: true } });
  assert.equal("puppetStates" in resolveFeatures({ puppetStates: { enabled: false } }, { puppetStates: { enabled: false } }), false);
});

// Listen in was a feature a scenario or a game could switch off until 2026-11-02,
// when Rostra, the social network, took its place. A save that still carries
// the key, on or off, loads without it: it is dropped like any feature this
// build does not define.
test("an older save's listenIn setting is dropped from a scenario and from a game", () => {
  const scenario = normalizeFeatureSettings({ groups: false, listenIn: { enabled: false } });
  assert.deepEqual(scenario, { ...featureDefaults(), groups: { enabled: false } });
  assert.equal("listenIn" in scenario, false);
  assert.equal(FEATURE_DEFINITIONS.some((definition) => definition.key === "listenIn"), false);
  assert.deepEqual(normalizeFeatureOverrides({ listenIn: { enabled: true } }), {});
  assert.equal("listenIn" in resolveFeatures({ listenIn: { enabled: false } }, { listenIn: { enabled: true } }), false);
});

test("legacy scripted-event text migrates to unconditional composable rules without changing its dated beat", () => {
  const events = normalizeScriptedEvents(`
    # comment
    1914-06-28 Archduke Franz Ferdinand is assassinated in Sarajevo.
  `);
  assert.equal(events.length, 1);
  assert.equal(events[0].date, "1914-06-28");
  assert.equal(events[0].text, "Archduke Franz Ferdinand is assassinated in Sarajevo.");
  assert.equal(events[0].textMode, "generated");
  assert.deepEqual(events[0].trigger, { mode: "rules", operator: "all", conditions: [], percent: 100 });
  assert.match(events[0].id, /^scripted-/);
});

test("CSE-v1 modes migrate into composable condition + chance rules", () => {
  const events = normalizeScriptedEvents([
    {
      id: "curragh-incident",
      date: "1914-03-21",
      text: "Curragh officers refuse orders.",
      trigger: {
        mode: "conditional",
        operator: "any",
        conditions: [{ type: "polity_exists", polityId: "GBR" }],
      },
    },
    {
      id: "chance-event",
      date: "1914-03-22",
      text: "A chance event happens.",
      trigger: { mode: "chance", percent: 40 },
    },
  ]);
  assert.deepEqual(events[0].trigger, {
    mode: "rules",
    operator: "any",
    conditions: [{ type: "polity_exists", polityId: "GBR" }],
    percent: 100,
  });
  assert.deepEqual(events[1].trigger, {
    mode: "rules",
    operator: "all",
    conditions: [],
    percent: 40,
  });
});

test("structured rules preserve threshold groups, chance and safe predicate fields", () => {
  const [event] = normalizeScriptedEvents([{
    id: "two-of-three",
    date: "1914-03-21",
    text: "Two of three prerequisites are enough.",
    trigger: {
      mode: "rules",
      operator: "at_least",
      requiredCount: 2,
      percent: 50,
      conditions: [
        { type: "institution_member_status", institutionId: "triple-entente", polityId: "GBR", status: "observer" },
        { type: "polity_subordinate_to", polityId: "SER", overlordId: "RUS", kind: "client" },
        { type: "political_actor_exists", polityId: "GER" },
      ],
    },
  }]);
  assert.equal(event.id, "two-of-three");
  assert.deepEqual(event.trigger, {
    mode: "rules",
    operator: "at_least",
    requiredCount: 2,
    conditions: [
      { type: "institution_member_status", polityId: "GBR", institutionId: "triple-entente", status: "observer" },
      { type: "polity_subordinate_to", polityId: "SER", overlordId: "RUS", kind: "client" },
      { type: "political_actor_exists", polityId: "GER" },
    ],
    percent: 50,
  });
});

test("a malformed old Conditional with no conditions remains fail-closed", () => {
  const [event] = normalizeScriptedEvents([{
    id: "broken-old-condition",
    date: "1914-03-21",
    text: "This must not become unconditional.",
    trigger: { mode: "conditional", conditions: [] },
  }]);
  assert.deepEqual(event.trigger, { mode: "invalid" });
});

test("a beat's own id in another script is its own, as its English twin's is", () => {
  // Cut to a-z and 0-9, "Событие 1" and "Глава 1" were both "1" (the second
  // "1-2"), so which beat held "1", and so counted as fired, hung on the order
  // they were written in.
  const ids = (rows) => normalizeScriptedEvents(rows.map(([id, date]) => ({ id, date, text: "A beat." }))).map((event) => event.id);
  assert.deepEqual(ids([["beat-1", "1914-01-01"], ["Chapter 1", "1915-01-01"], ["already.v2:a", "1916-01-01"]]), ["beat-1", "chapter-1", "already.v2:a"], "as they always were");
  for (const pair of [["Событие 1", "Глава 1"], ["事件一", "第一章"], ["حدث ١", "فصل ١"]]) {
    const [first, second] = ids([[pair[0], "1914-01-01"], [pair[1], "1915-01-01"]]);
    assert.notEqual(first, second, pair[0]);
    assert.match(first, /^u-[a-z0-9]+$/, pair[0]);
    // The same beat whatever the order, or whatever else, it is written with.
    assert.deepEqual(ids([[pair[1], "1915-01-01"], [pair[0], "1914-01-01"]]), [first, second], pair[0]);
    assert.deepEqual(ids([[pair[0], "1914-01-01"]]), [first], pair[0]);
  }
});

test("a beat's title is its first sentence in every script, and an English beat keeps the title it had", () => {
  const titleOf = (text) => normalizeScriptedEvents(`1914-06-28 ${text}`)[0].title;
  assert.equal(titleOf("Archduke Franz Ferdinand is assassinated in Sarajevo. War follows within weeks."), "Archduke Franz Ferdinand is assassinated in Sarajevo");
  assert.equal(titleOf("Germany's GDP grew 3.5 percent in the year. Then the crash came."), "Germany's GDP grew 3.5 percent in the year");
  assert.equal(titleOf("The U.S. Congress declares war on Spain. Fighting begins in Cuba."), "The U.S. Congress declares war on Spain");
  // Read as ". ! ?" and a space, a beat in Chinese or Japanese was one sentence.
  assert.equal(titleOf("第一次世界大战在欧洲全面爆发。德国入侵比利时，英国随即宣战。"), "第一次世界大战在欧洲全面爆发");
  assert.equal(titleOf("ドイツがベルギーに侵攻しました。イギリスはドイツに宣戦布告しました。"), "ドイツがベルギーに侵攻しました");
  assert.equal(titleOf("هل ستعلن مصر الحرب على جارتها الشمالية؟ الحكومة تجتمع."), "هل ستعلن مصر الحرب على جارتها الشمالية");
  // A beat of one sentence, or none, is its own title.
  assert.equal(titleOf("战争爆发"), "战争爆发");
});

// ---- World direction: the director's settings ----

test("world direction ships on, at the built-in pace, with the one-third floor checked and no priority rules", () => {
  assert.deepEqual(featureDefaults().worldDirection, { enabled: true, eventPace: 100, worldShare: 35, priorityRules: "", scriptedEvents: [], territoryTempo: 0 });
  assert.deepEqual(worldDirectionOf(featureDefaults()), { eventPace: 100, worldShare: 35, priorityRules: "", scriptedEvents: [], programEvents: [], territoryTempo: 0 });
});

test("its numbers are clamped to their range and rounded to whole percents", () => {
  const settings = normalizeFeatureSettings({ worldDirection: { eventPace: 1000, worldShare: -5 } }).worldDirection;
  assert.equal(settings.eventPace, 250);
  assert.equal(settings.worldShare, 0);
  assert.equal(normalizeFeatureSettings({ worldDirection: { eventPace: "62.4" } }).worldDirection.eventPace, 62);
});

test("priority rules are text: trimmed, line endings normalised, bounded, and never a number", () => {
  const read = (value) => normalizeFeatureSettings({ worldDirection: { priorityRules: value } }).worldDirection.priorityRules;
  assert.equal(read("  No nuclear weapons before 1945.\r\nThe Ottoman Empire endures.  "), "No nuclear weapons before 1945.\nThe Ottoman Empire endures.");
  assert.equal(read(42), "");
  assert.equal(read(null), "");
  assert.equal(read("   "), "");
  assert.equal(read("x".repeat(5000)).length, 2400);
});

test("a game overrides the director field by field, and a blank rule follows the scenario", () => {
  const scenario = { worldDirection: { eventPace: 60, worldShare: 50, priorityRules: "The Tsar survives." } };
  assert.deepEqual(normalizeFeatureOverrides({ worldDirection: { eventPace: 150, priorityRules: "" } }), { worldDirection: { eventPace: 150 } });
  const resolved = resolveFeatures(scenario, { worldDirection: { eventPace: 150, priorityRules: "  " } });
  assert.deepEqual(worldDirectionOf(resolved), { eventPace: 150, worldShare: 50, priorityRules: "The Tsar survives.", scriptedEvents: [], programEvents: [], territoryTempo: 0 });
  const own = resolveFeatures(scenario, { worldDirection: { priorityRules: "The Tsar may fall." } });
  assert.equal(worldDirectionOf(own).priorityRules, "The Tsar may fall.");
});

test("world direction switched off is nothing to enforce", () => {
  assert.equal(worldDirectionOf(resolveFeatures({ worldDirection: false }, {})), null);
  assert.equal(worldDirectionOf(resolveFeatures({ worldDirection: { priorityRules: "x" } }, { worldDirection: { enabled: false } })), null);
  assert.equal(worldDirectionOf(null), null);
  assert.equal(worldDirectionOf({}), null);
});

test("Player focus: the scenario sets the default level and a game chooses its own", () => {
  assert.equal(playerFocusOf(featureDefaults()), "balanced");

  const scenario = { playerFocus: { level: "spotlight" } };
  assert.equal(playerFocusOf(resolveFeatures(scenario, null)), "spotlight", "a new game starts where the scenario says");
  assert.equal(playerFocusOf(resolveFeatures(scenario, { playerFocus: { level: "world-first" } })), "world-first", "the player's own choice wins");
  assert.deepEqual(
    normalizeFeatureOverrides({ playerFocus: { level: "focused" } }),
    { playerFocus: { level: "focused" } },
    "a game stores only the level it chose",
  );

  // A level this build does not know (an older scenario, a typo in an import)
  // is not set at all, so the scenario's default or the built-in one stands.
  assert.equal(playerFocusOf(resolveFeatures({ playerFocus: { level: "loudest" } }, null)), "balanced");
  assert.equal(playerFocusOf(resolveFeatures(scenario, { playerFocus: { level: "" } })), "spotlight");
  assert.deepEqual(normalizeFeatureOverrides({ playerFocus: { level: "nonsense" } }), {});

  // The feature has no on/off: it is a choice of level, so an "off" stored by
  // an older build or an import is ignored rather than silently cancelling the
  // player's share.
  assert.equal(playerFocusOf(resolveFeatures({ playerFocus: { enabled: false, level: "focused" } }, null)), "focused");
  assert.deepEqual(normalizeFeatureOverrides({ playerFocus: { enabled: false, level: "focused" } }), { playerFocus: { level: "focused" } });
  assert.equal(featureDefaults().playerFocus.enabled, true);
});

test("Changing one feature's override keeps the game's other overrides", () => {
  const game = { espionage: { enabled: false }, idleDiplomacy: { averageMinutes: 30 } };
  assert.deepEqual(
    withFeatureOverride(game, "playerFocus", { level: "spotlight" }),
    { espionage: { enabled: false }, idleDiplomacy: { averageMinutes: 30 }, playerFocus: { level: "spotlight" } },
  );
  // Back to the scenario default: only Player focus goes.
  const focused = { ...game, playerFocus: { level: "focused" } };
  assert.deepEqual(withFeatureOverride(focused, "playerFocus", null), game);
  assert.deepEqual(withFeatureOverride(focused, "playerFocus", { level: undefined }), game);
  assert.deepEqual(withFeatureOverride(null, "playerFocus", { level: "balanced" }), { playerFocus: { level: "balanced" } });
  assert.deepEqual(game, { espionage: { enabled: false }, idleDiplomacy: { averageMinutes: 30 } }, "the input is not changed");
});

test("scripted event normalization preserves weighted outcomes and new canonical predicates", () => {
  const [row] = normalizeScriptedEvents([{
    id: "election", date: "2028-01-01", text: "Election resolves.", textMode: "exact",
    trigger: { mode: "rules", operator: "all", percent: 100, conditions: [
      { type: "polity_controls_region", polityId: "A", regionId: "R1", baseOwner: "B" },
      { type: "scripted_outcome_selected", eventId: "prior", outcomeId: "reform" },
    ] },
    outcomes: [
      { id: "a", text: "A wins.", weight: 25 },
      { id: "b", text: "B wins.", weight: 75 },
    ],
  }]);
  assert.equal(row.textMode, "exact");
  assert.equal(row.outcomes.length, 2);
  assert.equal(row.outcomes[1].weight, 75);
  assert.equal(row.trigger.conditions[0].regionId, "R1");
  assert.equal(row.trigger.conditions[0].baseOwner, "B");
  assert.equal(row.trigger.conditions[1].eventId, "prior");
  assert.equal(row.trigger.conditions[1].outcomeId, "reform");

  const saved = normalizeFeatureSettings({
    worldDirection: { scriptedEvents: [row] },
  }).worldDirection.scriptedEvents;
  assert.equal(saved[0].textMode, "exact", "scenario save normalization must keep the wording mode");
  assert.equal(saved[0].outcomes.length, 2, "scenario save normalization must keep mutually exclusive outcomes");
  assert.equal(saved[0].outcomes[0].id, "a");
  assert.equal(saved[0].outcomes[1].weight, 75);
  assert.equal(saved[0].trigger.conditions[0].regionId, "R1");
  assert.equal(saved[0].trigger.conditions[1].outcomeId, "reform");
});

// A scripted event decided by its program (src/runtime/language/): its program
// is kept as data, its conditions for the program to read, and the time skip's
// dated planner never takes it, so it never becomes a beat the AI is asked to
// tell, nor is recorded as skipped on its date.
test("an event decided by a program keeps its program and its conditions, and is given apart from the dated beats", () => {
  const program = { format: "oh-event-program", version: 1, variables: [], scripts: [{ when: { trigger: "turn" }, do: [{ op: "happen" }] }] };
  const events = normalizeScriptedEvents([
    { id: "dated", date: "1914-06-28", text: "The archduke is shot.", trigger: { mode: "always" } },
    { id: "programmed", date: "1914-07-01", text: "The crisis.", trigger: { mode: "program", operator: "any", conditions: [{ type: "polity_exists", polityId: "Serbia" }] }, program },
    { id: "rules-with-program", date: "1914-07-02", text: "Not a program event.", trigger: { mode: "rules" }, program },
  ]);
  const byId = Object.fromEntries(events.map((event) => [event.id, event]));
  assert.deepEqual(byId.programmed.trigger, { mode: "program", operator: "any", conditions: [{ type: "polity_exists", polityId: "Serbia" }] });
  assert.deepEqual(byId.programmed.program, program);
  assert.equal("program" in byId["rules-with-program"], false, "only a program event keeps a program");
  const direction = worldDirectionOf(resolveFeatures({ worldDirection: { scriptedEvents: events } }, {}));
  assert.deepEqual(direction.scriptedEvents.map((event) => event.id), ["dated", "rules-with-program"]);
  assert.deepEqual(direction.programEvents.map((event) => event.id), ["programmed"]);
  // Too large a program is not kept.
  const huge = { ...program, scripts: Array.from({ length: 4000 }, () => ({ when: { trigger: "turn" }, do: [{ op: "note", text: "x".repeat(80) }] })) };
  assert.equal("program" in normalizeScriptedEvents([{ id: "h", date: "1914-01-01", text: "x", trigger: { mode: "program" }, program: huge }])[0], false);
});

test("N031 player-control predicates survive scenario normalization",()=>{
 const types=["polity_player_controlled","polity_not_player_controlled"];
 const [e]=normalizeScriptedEvents([{id:"election-test",date:"1914-03-21",text:"Election",trigger:{mode:"rules",operator:"all",percent:100,conditions:types.map(type=>({type,polityId:"GER"}))}}]);
 assert.deepEqual(e.trigger.conditions,types.map(type=>({type,polityId:"GER"})));
 assert.deepEqual(normalizeScriptedEvents([e]),[e]);
});
