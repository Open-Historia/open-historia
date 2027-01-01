/*! Open Historia — turning the regions chosen in diplomacy into cessions. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import test from "node:test";
import { peaceImpacts, termsImpacts } from "../AI/warAndPeace.js";
import { cessionMap } from "../AI/cessionMap.js";
import { regionChoices, regionField, regionList, regionText } from "./peaceRegions.js";
import { termsFromForm } from "./peaceDraft.js";

const viewer = "Aland", enemy = "Borduria";
const parties = { from: viewer, to: enemy };
const war = { sideA: [viewer], sideB: [enemy] };
const catalog = [
  ["a", "Aldburg"], ["b", "Malé"], ["c", "North, East"], ["d", "Fort"], ["e", "Fort"], ["f", "Valley"],
].map(([id, name], i) => ({ id, name, country: i === 0 ? viewer : enemy, lat: 10, lng: i + 1 }));
const world = { regionOwnershipOverrides: { b: viewer, c: enemy, f: "Doria" }, regionSovereigntyOverrides: { b: enemy, f: enemy } };
const translate = name => ({ Malé: "Мале", "North, East": "Север, Восток", Fort: "Форт" }[name]);
const choose = (side, ground, aliases) => regionChoices(cessionMap(world, catalog, [viewer, enemy],
  peaceImpacts(world, war, ground))(side), aliases, translate, "ru");

test("a local name or a renamed district is resolved in the same direction as a signed clause", () => {
  const regions = choose(enemy, "restored", { b: "Столица" });
  for (const query of ["Ма", "male", "Стол"]) {
    assert.equal(regionField(regions, { query }).matches[0].ref, "Malé");
  }
  assert.equal(regionField(regions, { query: "Ма" }).invalid, true);
  const a = regionField(regions, { query: "Столица" });
  const b = regionField(regions, { query: "Север, Восток" });
  assert.deepEqual(b.refs, ["North, East"]);
  assert.deepEqual(regionField(regions, { query: "Мале，Valley" }).refs, ["Malé", "Valley"]);
  const terms = termsFromForm({ viewer, enemy, theirs: [...a.refs, ...b.refs], ours: ["Aldburg"] });
  const signed = termsImpacts(world, terms, { ...parties, regions: catalog });
  assert.deepEqual(signed.impacts.regionTransfers.map(r => [r.regionId, r.toCode]), [["b", viewer], ["c", viewer], ["a", enemy]]);
  const next = choose(enemy, "as held");
  assert.ok(regionField(next, { picked: a.refs }).invalid);
  assert.equal(regionField(next, { picked: b.refs }).invalid, false);
  assert.equal(choose(viewer, "as held").exact("Мале").id, "b");
});

test("identically named districts are picked by id and never default to the first", () => {
  const options = choose(enemy, "restored");
  assert.equal(regionField(options, { query: "Fort" }).invalid, true);
  const rows = regionField(options, { query: "Форт" }).matches;
  assert.equal(rows.length, 2);
  assert.notEqual(rows[0].text, rows[1].text);
  const move = ref => termsImpacts(world, { cessions: [{ region: ref, to: viewer }] }, { ...parties, regions: catalog });
  assert.equal(move("Fort").missed.length, 1);
  assert.equal(move("e").impacts.regionTransfers[0].regionId, "e");
  assert.equal(move("e").ceded[0].region, "e");
  assert.equal(regionList(["e"], catalog, translate, "ru"), "Форт (10.00°, 5.00°)");
  assert.deepEqual(regionField(options, null, ["North, East"]).refs, ["North, East"]);
});

test("a split province can contribute only the giver's share, and restored ground returns it once", () => {
  const partition = { ...world, forces: { bases: { c: enemy }, shares: { c: { [viewer]: .25, [enemy]: .75 } } } };
  const make = territory => cessionMap(partition, catalog, [viewer, enemy], peaceImpacts(partition, war, territory));
  assert.equal(make("as held")(viewer).resolve("c").share, .25);
  assert.equal(make("as held")(enemy).resolve("c").share, .75);
  assert.equal(make("restored")(viewer).resolve("c"), null);
  assert.equal(make("restored")(enemy).resolve("c").share, 1);
});

test("a translated part of a name finds the full official district without making the abbreviation a cession", () => {
  const regions = [{ id: "m", name: "Comunidad de Madrid", country: enemy }, { id: "e", name: "Extremadura", country: enemy }];
  const options = regionChoices(cessionMap({}, regions, [enemy])(enemy), {}, name => name === "Madrid" ? "Мадрид" : null, "ru");
  for (const query of ["Мад", "Mad", "Мадрид", "Madrid"]) {
    const field = regionField(options, { query });
    assert.equal(field.matches[0].ref, regions[0].name);
    assert.ok(field.invalid);
  }
  assert.equal(regionField(options, { picked: [regions[0].name] }).invalid, false);
});

test("loading the map cannot replace typed names or silently restore a removed demand", () => {
  const regions = choose(enemy, "restored");
  const original = ["North, East", "Malé"];
  assert.deepEqual(regionField(regions, "North, East, Malé", original).refs, original);
  assert.deepEqual(regionField(regions, "", original).refs, []);
  const next = regionField(regions, "Север, Восток", original);
  assert.deepEqual(next.refs, ["North, East"]);
  assert.equal(next.query, "Север, Восток");
  assert.ok(regionField(regions, "North", original).invalid);
  assert.equal(regionText({ picked: original, query: "Vall" }), "North, East, Malé, Vall");
  assert.equal(regionText("Malé"), "Malé");
});

test("a localised demand gives the chosen Minsk to the victor and leaves its namesake alone", async () => {
  const { loadRegionLabels } = await import("../../runtime/regionLabels.js");
  await loadRegionLabels("ru");
  const regions = ["BLR.5_1", "BLR.7_1"].map((id, i) => ({ id, name: "Minsk", country: enemy, lat: 54, lng: 27 + i }));
  const options = regionChoices(cessionMap({}, regions, [enemy])(enemy), {}, name => name === "Minsk" ? "Минск" : null, "ru");
  assert.ok(regionField(options, { query: "Minsk" }).invalid);
  assert.ok(regionField(options, { query: "Мин" }).invalid);
  for (const [i, query] of ["Минская область", "Минск"].entries()) {
    const { refs } = regionField(options, { query });
    assert.deepEqual(refs, [regions[i].id]);
    const terms = termsFromForm({ viewer, enemy, theirs: refs });
    const signed = termsImpacts({}, terms, { ...parties, regions });
    assert.deepEqual(signed.impacts.regionTransfers.map(r => [r.regionId, r.toCode]), [[regions[i].id, viewer]]);
    assert.equal(regionList(refs, regions, translate, "ru"), query + " (54.00°, " + (27 + i) + ".00°)");
  }
  assert.equal(regionList(["Comunidad de Madrid"], [{ id: "ESP.8_1", name: "Comunidad de Madrid" }], translate, "ru"), "Мадридское сообщество");
});

test("changing a border clause cannot silently replace a chosen region with its namesake across the border", () => {
  const regions = [
    { id: "n", name: "Hill", country: viewer, lat: 1, lng: 1 },
    { id: "s", name: "Hill", country: enemy, lat: 2, lng: 2 },
  ];
  const w = { regionOwnershipOverrides: { n: enemy, s: viewer }, regionSovereigntyOverrides: { n: viewer, s: enemy } };
  const maps = ground => cessionMap(w, regions, [viewer, enemy], peaceImpacts(w, war, ground));
  const places = ground => regionChoices(maps(ground)(enemy), {}, v => v, "en");
  const picked = regionField(places("restored"), "Hill").refs;
  assert.deepEqual(picked, ["s"]);
  assert.equal(places("as held").exact("Hill").id, "n");
  assert.ok(regionField(places("as held"), { picked }).invalid);
  assert.equal(regionList(picked, regions, v => v, "en"), "Hill (2.00°, 2.00°)");
  const exchange = termsFromForm({ viewer, enemy, theirs: picked,
    ours: [maps("restored")(viewer).resolve("Hill").ref] });
  assert.deepEqual(exchange.cessions.map(r => r.region).sort(), ["n", "s"]);
});
