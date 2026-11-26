/*! Desktop adapter for the shared native scenario reconciliation contract. */
import fs from "node:fs";

// Development/tests use the source. Installed desktop builds deliberately do
// not ship the renderer source tree: package-desktop builds the same contract
// into a self-contained Node module. No independent server compiler.
const source=new URL("../src/runtime/scenarioDiplomacyReview.js",import.meta.url);
const compiled=new URL("./scenarioDiplomacyReview.generated.mjs",import.meta.url);
const native=await import((fs.existsSync(source)?source:compiled).href);
export const applyReviewedScenarioDiplomacy=native.applyReviewedScenarioDiplomacy;
export const assertScenarioDiplomaticHistoryPatch=native.assertScenarioDiplomaticHistoryPatch;
