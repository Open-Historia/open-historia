/*! Open Historia — diplomatic shortcuts in country details. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { declarationFor } from "../../runtime/warDeclaration.js";
import { countryActions, countryComposer } from "./countryActions.js";

const actor = "France", target = "Germany";
const war = { id: "w1", status: "active", sideA: [actor], sideB: [target] };
const card = (world = {}, extra = {}) => countryActions({ actor, country: target, world, ...extra });
const controls = world => {
    const entry = card(world);
    return entry?.declare ? declarationFor(world, actor, entry.target) : null;
};

test("the card resolves the current country, including a renamed map owner, and never opens against self or a dissolved country", () => {
    const expected = { target, form: "deal", declare: true };
    assert.deepEqual(card({}, { country: "DEU" }), expected);
    const custom = {
        customRegions: true, regionOwnershipOverrides: { a: actor, b: target },
        polityOverrides: { [target]: { name: "Borduria", code: "BRD" } },
    };
    for (const country of ["Borduria", "BRD", target]) assert.deepEqual(card(custom, { country }), expected);
    for (const country of ["", "Removed", actor, "FRA"]) assert.equal(card({}, { country }), null);
    assert.equal(card({ polityOverrides: { [target]: { status: "dissolved" } } }), null);
});

test("negotiations follow the same opposing sides as chat in either direction, including a ceasefire", () => {
    for (const conflict of [war, { ...war, sideA: war.sideB, sideB: war.sideA }, { ...war, status: "ceasefire" }]) {
        assert.deepEqual(card({ wars: [conflict] }), { target, form: "peace", declare: false });
    }
    const coalition = { wars: [{ ...war, sideA: [actor, target], sideB: ["Spain"] }] };
    assert.equal(card(coalition).form, "deal");
    assert.equal(controls(coalition), null);
    assert.equal(controls({ puppets: [{ status: "active", puppet: target, overlord: actor }] }), null);
    assert.equal(controls({ wars: [{ ...war, status: "ended" }] }).defender, target);
});

test("shared seats, unseen events and unrelated covert relationships do not expose restricted controls", () => {
    const human = { shared: true, people: [actor, target] };
    assert.deepEqual(card({}, human), { target, form: "treaty", declare: false });
    assert.deepEqual(card({ wars: [war] }, human), { target, form: "peace", declare: false });
    assert.deepEqual(card({}, { shared: true }), { target, form: "", declare: false });
    assert.deepEqual(card({ wars: [war] }, { unseen: true }), card({}, { unseen: true }));
    assert.deepEqual(card({}, { unseen: true }), { target, form: "", declare: false });
    const covert = { puppets: [{ puppet: target, overlord: "Spain", status: "active", secrecy: "covert" }] };
    assert.deepEqual(card(covert), card());
    assert.deepEqual(controls(covert), controls({}));
});

test("shortcuts can only open the matching permitted composer and respect existing offers", () => {
    const pair = { player: actor, counterpart: target };
    const peace = { ...pair, peaceWar: war, canProposePeace: true };
    const deal = { ...pair, treatyCounterpart: target };
    const treaty = { ...pair, canProposeTreaty: true };
    for (const [form, live] of [["peace", peace], ["deal", deal], ["treaty", treaty]]) {
        const request = { actor, target, form };
        assert.equal(countryComposer(request, live), form);
        assert.equal(countryComposer(request, pair), "");
        assert.equal(countryComposer(request, { ...live, player: "Spain" }), "");
        assert.equal(countryComposer(request, { ...live, counterpart: "Italy" }), "");
        assert.equal(countryComposer(request, { ...live, peaceWar: form === "peace" ? null : war }), "");
        assert.equal(countryComposer({ ...request, form: "" }, live), "");
    }
    assert.equal(countryComposer({ actor, target, form: "peace" }, { ...peace, canProposePeace: false }), "");
    assert.equal(countryComposer({ actor, target, form: "treaty" }, { ...treaty, canProposeTreaty: false }), "");
});

test("both country details mount the same declaration review and chat only opens a draft for the requested thread", () => {
    const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
    assert.match(read("../Selection/CountryPanel.jsx"), /<CountryActions [^>]*country=\{polityKey\}/);
    assert.match(read("stats.jsx"), /<CountryActions [^>]*country=\{targetCountry\}/);
    const actions = read("CountryActions.jsx");
    assert.match(actions, /<DeclareWar [^>]*busy=\{running \|\| busy\}/);
    assert.match(actions, /requestDiplomaticChat\(/);
    assert.doesNotMatch(actions, /declarationPatch|sendPeace|sendTreaty/);
    const chat = read("chat.jsx");
    assert.doesNotMatch(chat, /DeclareWar|diplomacy\.declareWar/);
    assert.match(chat, /requested\.actor !== identity\.country/);
    assert.match(chat, /requested\.campaign !== campaignId/);
    assert.match(chat, /requested\.revision !== \(identity\.playerControl/);
    assert.match(chat, /sameChatId\(countryAction\?\.chatId, activeChat\.id\)/);
    for (const id of ["existing.id", "newChat.id", "pending.id"]) assert.ok(chat.includes(`openForm(${id})`));
});

test("new talks go to the right coalition leader while a reply stays with the original signatory", () => {
    const wars = [{ ...war, sideB: ["Spain", target, "Italy"] }];
    assert.deepEqual(card({ wars }), { target, address: "Spain", form: "peace", declare: false });
    assert.equal(card({ wars }, { shared: true, people: [actor, target] }).address, undefined);
    assert.equal(card({ wars }, { shared: true, people: [actor, "Italy"] }).address, "Italy");
    const peaceOffers = [{ id: "c", from: target, to: actor, status: "open", warId: war.id, terms: { territory: "restored" } }];
    assert.equal(card({ wars, peaceOffers }).address, undefined);
    assert.equal(card({ wars }, { unseen: true }).address, undefined);
});
