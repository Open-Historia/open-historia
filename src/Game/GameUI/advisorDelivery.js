/*! Open Historia — wait only for a safe write, never repeat model generation. AGPL-3.0-or-later. */
import { HELD_TURN, TURN_RUNNING_NOTE, getHeldTurn, getParkedTurn, isSimulationBusy } from "../AI/simulationStatus.js";
import { advisorHandles } from "../AI/advisorAutopilot.js";
import { readCarryOutBlock } from "../AI/advisorCarryOut.js";
import { diffGameDays } from "../../runtime/gameDates.js";
import { PERIOD_DAYS } from "../../runtime/continuousDay.js";

export const TURN_CHANGED = "The turn changed. Review this item before proceeding.";
export const TURN_HELD = "The turn is still running. Review this item when it ends.";
const heldHere = () => Boolean(getParkedTurn() || Object.values(HELD_TURN).some(kind => getHeldTurn(kind)));
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const needsReview = () => { throw new Error(TURN_CHANGED); };
const sameDay = (a, b) => Number(a.round ?? 1) === Number(b.round ?? 1) && a.gameDate === b.gameDate;

// Only the saved clock can account for a date change. A new period starts
// on its first tick (including the first day of a new campaign). Never
// cross a skip, an older save, or more than one period of elapsed time.
export const letterClockAdvanced = (turn, game, history) => {
    const elapsed = diffGameDays(turn.gameDate, game.gameDate);
    if (!(elapsed > 0 && elapsed <= PERIOD_DAYS) || !Array.isArray(history)) return false;
    const start = Number(turn.round ?? 1);
    let round = Number(game.round ?? 1);
    if (!Number.isSafeInteger(start) || start < 1 || (round !== start && round !== start + 1)) return false;
    let end = game.gameDate;
    for (const row of history) {
        if (row?.mode !== "clock" || row.source !== "native" || row.round !== round || row.toDate !== end) return false;
        const span = diffGameDays(row.fromDate, end);
        if (!(span > 0 && span <= PERIOD_DAYS)) return false;
        if (round === start) return diffGameDays(row.fromDate, turn.gameDate) > 0 && diffGameDays(turn.gameDate, end) > 0;
        if (row.fromDate === turn.gameDate) return true;
        end = row.fromDate;
        round--;
    }
    return false;
};

// One bounded wait budget for the entire answer. Do not enterSimulation here:
// each door still refuses a running turn, including one we own ourselves.
export const advisorDelivery = ({
    turn, readGame, stillHere, onWait = () => {}, busy = isSimulationBusy, held = heldHere,
    pause = sleep, now = Date.now, timeout = 30000, readClockHistory = null,
}) => {
    let waited = 0;
    const perform = async (kind, apply) => {
        // A delayed or retried automatic batch has no authority to end a war.
        if (kind === "peace" && turn.autopilot) needsReview();
        const clockLetter = kind === "letter" && turn.automatic && typeof readClockHistory === "function";
        const checkAuthority = game => {
            if (!stillHere() || !game || !turn.country || game.country !== turn.country
                || (game.playerControl?.revision ?? 0) !== turn.revision || (clockLetter && game.humanCountries?.length)) needsReview();
            if (turn.automatic && (kind !== "order" || turn.autopilot)) {
                const permission = kind === "order" ? "actions" : kind === "statement" ? "statements" : "diplomacy";
                if (!advisorHandles(game, permission)) needsReview();
            }
            if (busy()) throw new Error(TURN_RUNNING_NOTE);
        };
        let retries = 0;
        for (;;) {
            if (!stillHere()) needsReview();
            if (held() || retries > 6) throw new Error(TURN_HELD);
            if (busy() || retries > 0) {
                if (waited >= timeout) throw new Error(TURN_HELD);
                const start = now();
                onWait(true);
                try {
                    do {
                        await pause(250);
                        if (!stillHere()) needsReview();
                        if (held() || (busy() && waited + now() - start >= timeout)) throw new Error(TURN_HELD);
                    } while (busy());
                } finally {
                    waited += Math.max(0, now() - start);
                    onWait(false);
                }
            }
            let started = false;
            try {
                const current = await readGame();
                checkAuthority(current);
                if (!sameDay(turn, current)) {
                    if (!clockLetter) needsReview();
                    const history = await readClockHistory(current);
                    if (!letterClockAdvanced(turn, current, history)) {
                        // Game and history may have been read on opposite sides of midnight.
                        const latest = await readGame();
                        checkAuthority(latest);
                        if (!sameDay(current, latest)) throw new Error(TURN_RUNNING_NOTE);
                        needsReview();
                    }
                    checkAuthority(current);
                }
                // postAdvisorLetter checks both its dated bundle and the
                // queued write. If midnight fell between them, rebuild the
                // unsent letter from fresh data, including its timestamp.
                const guard = ({ game }) => {
                    checkAuthority(game);
                    if (!sameDay(current, game)) {
                        if (clockLetter) throw new Error(TURN_RUNNING_NOTE);
                        needsReview();
                    }
                };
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
