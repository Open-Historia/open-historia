/*! Open Historia — peace answers stay with their campaign, AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { assertCampaignUnchanged } from "../../runtime/campaignGuard.js";

// Run the actual async entry point without importing gameplay's JSX/provider
// graph. The reads and canonical store are controlled so a switch can happen
// at each await, including while the commit waits for the write queue.
const source = readFileSync(new URL("./gameplay.js", import.meta.url), "utf8");
const functionSource = source.slice(source.indexOf("export const answerPeaceInChat ="), source.indexOf("// A scene the player is in the middle of.", source.indexOf("export const answerPeaceInChat =")))
    .replace("export const answerPeaceInChat =", "return");

const setup = (switchAt = "") => {
    let active = "a";
    const urls = { game: "a:1" };
    const writes = [];
    const switchNow = () => { active = "b"; urls.game = "b:2"; };
    const dependencies = {
        activeCampaignId: () => active,
        normalizeString: (value) => String(value ?? "").trim(),
        JSON_URLS: urls,
        assertCampaignUnchanged,
        readGameData: async () => {
            if (switchAt === "game") switchNow();
            return { country: "France", gameDate: "2000-01-01", round: 1 };
        },
        readPeaceVerdict: () => ({ verdict: "accept" }),
        peaceRegionCatalog: async () => {
            if (switchAt === "regions") switchNow();
            if (switchAt === "roundtrip") urls.game = "a:3";
            return [];
        },
        mutateCanonicalTurnState: async (mutator, options) => {
            if (switchAt === "queue") switchNow();
            const update = mutator({ world: { peace: false } });
            if (update) {
                assert.equal(options.expectedGameId, active, "the store refuses a mismatched campaign");
                writes.push({ update, options });
            }
        },
        answerPeaceProposal: (world) => ({ outcome: "accepted", world: { ...world, peace: true } }),
        humanCountriesOf: (game) => [game.country],
        filterToRenderedRegions: (regions) => regions,
        logDebugEvent: () => {},
    };
    return { answer: new Function(...Object.keys(dependencies), functionSource)(...Object.values(dependencies)), writes };
};

test("peace from a lazy reply stamped in another campaign is refused before reading", async () => {
    const { answer, writes } = setup();
    await assert.rejects(answer({ expectedGameId: "old", speaker: "Germany", line: "accept" }), /campaign/);
    assert.deepEqual(writes, []);
});

for (const stage of ["game", "regions", "queue", "roundtrip"]) {
    test(`peace is not recorded after a campaign switch during ${stage}`, async () => {
        const { answer, writes } = setup(stage);
        await assert.rejects(answer({ speaker: "Germany", line: "accept" }), /campaign/);
        assert.deepEqual(writes, []);
    });
}

test("peace in the same campaign carries its identity through the canonical commit", async () => {
    const { answer, writes } = setup();
    assert.equal((await answer({ speaker: "Germany", line: "accept" })).outcome, "accepted");
    assert.deepEqual(writes, [{ update: { world: { peace: true } }, options: { expectedGameId: "a" } }]);
});
