/*! Open Historia — wait only for a safe write, never repeat model generation. AGPL-3.0-or-later. */
import { HELD_TURN, TURN_RUNNING_NOTE, getHeldTurn, getParkedTurn, isSimulationBusy } from "../AI/simulationStatus.js";
import { advisorAsksFirst, advisorHandles } from "../AI/advisorAutopilot.js";
import { readCarryOutBlock } from "../AI/advisorCarryOut.js";

export const TURN_CHANGED = "The turn changed. Review this item before proceeding.";
export const TURN_HELD = "The turn is still running. Review this item when it ends.";
const heldHere = () => Boolean(getParkedTurn() || Object.values(HELD_TURN).some(kind => getHeldTurn(kind)));
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const needsReview = () => { throw new Error(TURN_CHANGED); };

// One bounded wait budget for the entire answer. Do not enterSimulation here:
// each door still refuses a running turn, including one we own ourselves.
export const advisorDelivery = ({
    turn, readGame, stillHere, onWait = () => {}, busy = isSimulationBusy, held = heldHere,
    pause = sleep, now = Date.now, timeout = 30000,
}) => {
    let waited = 0;
    const perform = async (kind, apply) => {
        const guard = ({ game }) => {
            if (!stillHere() || !game || !turn.country || game.country !== turn.country
                || (game.playerControl?.revision ?? 0) !== turn.revision
                || Number(game.round ?? 1) !== Number(turn.round) || game.gameDate !== turn.gameDate) needsReview();
            if (turn.automatic && (kind !== "order" || turn.autopilot)) {
                const permission = kind === "order" ? "actions" : kind === "statement" ? "statements" : "diplomacy";
                if (!advisorHandles(game, permission) || (kind === "peace" && turn.autopilot && advisorAsksFirst(game))) needsReview();
            }
            if (busy()) throw new Error(TURN_RUNNING_NOTE);
        };
        let retries = 0;
        for (;;) {
            if (!stillHere()) needsReview();
            if (held() || waited >= timeout || retries > 6) throw new Error(TURN_HELD);
            if (busy() || retries > 0) {
                const start = now();
                onWait(true);
                try {
                    do {
                        await pause(250);
                        if (!stillHere()) needsReview();
                        if (held() || waited + now() - start >= timeout) throw new Error(TURN_HELD);
                    } while (busy());
                } finally {
                    waited += Math.max(0, now() - start);
                    onWait(false);
                }
            }
            let started = false;
            try {
                guard({ game: await readGame() });
                started = true;
                return await apply(guard);
            } catch (error) {
                // In these two paths TURN_RUNNING_NOTE can only precede the
                // write. A peace offer or deal may already have sent a letter.
                if (error?.message !== TURN_RUNNING_NOTE || (started && kind !== "letter" && kind !== "order")) throw error;
                retries++;
            }
        }
    };
    return perform;
};

// A receipt proves which letter failed, never authority to resend it.
// Old saves have only a recipient list. Do not guess among two such letters,
// even if only one refusal survived, or create a second Send button.
const sameNames = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length
    && a.every((name, i) => name === b[i]);
export const recoverableLetters = (row, block) => {
    if (!row?.id || row.role !== "advisor" || row.streaming || !Array.isArray(row.carriedOut) || !Array.isArray(block)) return [];
    const letters = readCarryOutBlock(block).deeds.filter(deed => deed.kind === "letter");
    const result = [];
    row.carriedOut.forEach((receipt, index) => {
        if (receipt?.kind !== "letter" || receipt.ok !== false || ![TURN_RUNNING_NOTE, TURN_CHANGED, TURN_HELD].includes(receipt.error)) return;
        const matches = letters.filter(deed => sameNames(deed.to, receipt.to));
        if (matches.length !== 1 || row.carriedOut.some((entry, other) =>
            other !== index && entry?.kind === "letter" && sameNames(entry.to, receipt.to))) return;
        const deed = matches[0];
        if (Array.isArray(row.carryOutWaiting) && row.carryOutWaiting.some(entry =>
            entry?.kind === "letter" && sameNames(entry.to, deed.to) && entry.text === deed.text)) return;
        result.push({ index, deed });
    });
    return result;
};
