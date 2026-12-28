/*! Open Historia — orders to subjects. AGPL-3.0-or-later. */
import test from "node:test";
import assert from "node:assert/strict";
import { normalizeWorldState } from "../../runtime/gameState.js";
import { describePuppetBriefing, puppetBriefingFor } from "../../runtime/puppets.js";
import { subjectWars, isWarOrderText, readWarOrder, warOrderChoice } from "../../runtime/puppetWar.js";
import { playerDiplomacy } from "./warAndPeace.js";

const owner = "Aland";
const subject = "Cisland";
const tie = { id: "tie", overlord: owner, puppet: subject, kind: "satellite", status: "active", secrecy: "covert", loyalty: 42 };
const war = { id: "north", title: "North", status: "active", sideA: [owner], sideB: ["Borduria"], startedDate: "1914-03-01" };
const fixture = (kind = "satellite") => normalizeWorldState({
  customRegions: true,
  regionOwnershipOverrides: { a: owner, b: "Borduria", c: subject, d: "Dinland" },
  polityOverrides: Object.fromEntries([owner, "Borduria", subject, "Dinland"].map((name) => [name, { code: name, name }])),
  wars: [war, { ...war, id: "south", title: "South", sideA: ["Dinland"], sideB: [owner] }],
  puppets: [{ ...tie, kind }],
});
const review = (world) => subjectWars(world, owner, subject);
const order = (world, choice, extra) => playerDiplomacy(world, {
  country: owner, op: "direct", to: subject, ref: choice.id, terms: { review: choice.review },
  date: "1914-03-10", round: 2, ...extra,
});

for (const kind of ["satellite", "protectorate"]) {
  test(kind + " joins only the selected war, survives reload and cannot join twice", () => {
    const world = fixture(kind);
    const choices = review(world).choices;
    assert.equal(choices.length, 2);
    for (const choice of choices) {
      const result = order(world, choice);
      assert.equal(result.error, "");
      assert.equal(result.accepted, true);
      const saved = normalizeWorldState(JSON.parse(JSON.stringify(result.world)));
      const selected = saved.wars.find((row) => row.id === choice.id);
      assert.deepEqual(selected[choice.id === "north" ? "sideA" : "sideB"], [owner, subject]);
      assert.deepEqual(saved.wars.find((row) => row.id !== choice.id), world.wars.find((row) => row.id !== choice.id));
      assert.deepEqual(review(saved).joined.map((row) => row.id), [choice.id]);
      assert.deepEqual(saved.puppets, world.puppets);
      assert.equal(order(saved, choice).world, saved);
      assert.equal(review(world).choices.length, 2);
    }
  });
}

test("an order cannot bypass a seat, changed authority, changed sides or a closed war", () => {
  const world = fixture();
  const choice = review(world).choices[0];
  const denied = (now, extra) => {
    const result = order(now, choice, extra);
    assert.ok(result.error);
    assert.equal(result.world, now);
    assert.equal(result.accepted, false);
  };
  for (const extra of [{ players: [owner, subject] }, { country: "Dinland" }, { to: "Dinland" },
    { terms: null }, { ref: "south" }]) denied(world, extra);
  for (const row of [{ kind: "client" }, { kind: "protectorate" }, { status: "released" },
    { status: "revolted" }, { overlord: "Dinland" }]) denied({ ...world, puppets: [{ ...tie, ...row }] });
  denied({ ...world, puppets: [] });
  denied({ ...world, puppets: [tie, { ...tie, id: "other", overlord: "Dinland" }] });
  denied({ ...world, wars: [] });
  denied({ ...world, polityOverrides: { ...world.polityOverrides, [subject]: { code: subject, name: subject, status: "dissolved" } } });
  for (const change of [{ status: "ended" }, { status: "ceasefire" }, { sideA: ["Dinland"] },
    { sideB: ["Dinland"] }, { sideB: [subject] }, { sideA: [owner, subject] }]) {
    denied({ ...world, wars: [{ ...world.wars[0], ...change }] });
  }
});

test("a direct order settles outstanding calls on both sides only in the selected war", () => {
  const world = fixture();
  const call = { warId: "north", status: "open", ally: subject, defender: owner };
  world.callsToArms = [call, { ...call, defender: "Borduria" }, { ...call, warId: "south" }];
  const { world: result } = order(world, review(world).choices[0]);
  assert.deepEqual(result.callsToArms.map((row) => row.status), ["honoured", "lapsed", "open"]);
});

test("standalone orders exclude questions and conditions", () => {
  for (const text of ["Вступай в войну!", "вступите в нашу войну.", "Присоединяйся к войне", "JOIN the  war", "参战！", "انضم إلى الحرب"]) {
    assert.equal(isWarOrderText(text), true, text);
  }
  assert.ok(isWarOrderText("Испания, вступай в войну на нашей стороне!", ["Spain", "Испания"]));
  assert.equal(isWarOrderText("Germany, join the war!", ["Spain"]), false);
  for (const text of ["Не вступай в войну", "Вступай в войну?", "Join the war if we are attacked", "Don't join the war", ""]) {
    assert.equal(isWarOrderText(text), false, text);
  }
});

test("one unambiguous command selects a war immediately, and repeated orders never join another", () => {
  const world = fixture();
  const names = { Borduria: "Бразилия", Dinland: "Канада" };
  const pick = (world, message) => warOrderChoice(review(world), readWarOrder(message, ["Испания", "Spain"]), name => names[name]);
  const single = { ...world, wars: world.wars.slice(0, 1) };
  assert.equal(pick(single, "Вступай в войну!").id, "north");
  assert.equal(pick(single, "Присоединяйся к войне").id, "north");
  assert.equal(pick(single, "Испания, приказываю тебе вступить в войну").id, "north");
  assert.equal(pick(single, "Join the war against Dinland"), null);
  assert.equal(pick(world, "Вступай в войну"), null);
  assert.equal(pick(world, "Вступай в войну против Бразилии").id, "north");
  assert.equal(pick(world, "Вступай в войну с Канадой").id, "south");
  assert.equal(pick(world, "Spain, join our war against Dinland!").id, "south");
  const joined = order(world, pick(world, "Join the war against Borduria")).world;
  assert.equal(pick(joined, "Join the war against Borduria").review, undefined);
  assert.equal(pick(joined, "Join the war"), null);
  for (const text of ["Не вступай в войну!", "вступай в войну, если спросят", "Вступай в войну против Бразилии?", "Spain, do not join the war"]) {
    assert.equal(pick(single, text), null);
  }
});

test("binding orders differ from a client's discretion, domestic autonomy and public knowledge", () => {
  for (const kind of ["satellite", "protectorate", "client"]) {
    const world = fixture(kind);
    const brief = (who) => describePuppetBriefing(puppetBriefingFor(world, who, { present: [owner, subject] }), who);
    assert.equal(brief("Dinland"), "");
    if (kind === "client") {
      assert.doesNotMatch(brief(subject), /binding/);
      assert.match(brief(subject), /decides for itself/);
    } else {
      assert.match(brief(subject), /binding, even in an ordinary chat/);
      assert.match(brief(subject), kind === "satellite" ? /all government decisions/ : /domestic policy stays local/);
    }
  }
});
