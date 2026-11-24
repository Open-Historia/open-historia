import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const card = fs.readFileSync(new URL("./NationalTreasuryCard.jsx", import.meta.url),"utf8");
const stats = fs.readFileSync(new URL("./stats.jsx",import.meta.url),"utf8");
test("Treasury is a native own-government National Stats card outside custom or generated stat sheet readiness",()=>{
 assert.match(stats, /statsView === "economy" && <NationalTreasuryCard target=\{resolvedTargetKey \|\| targetCountry\} shared=\{sharedGame\} own=\{isPlayer\} \/>/);
 assert.match(card,/nationalTreasuryView\(world, game, \{ target, shared \}\)/);
 assert.match(card,/shared \|\| view.status === "nonmonetary" \|\| \(!view.owner && !view.openingAvailable && !own\)/);
 assert.match(card,/useRuntimeState\("world", selectWorld\)/);
 assert.match(card,/formatTreasuryMinor\(view.liquidCashMinor\)/);
 assert.match(card,/receipt.ordinaryProjectMinor/);
 assert.match(card,/receipt.debtServiceMinor/);
 assert.match(card,/view.pendingRates/);
 assert.doesNotMatch(card,/mutateWorldState|writeWorldState|customStats/);
});
