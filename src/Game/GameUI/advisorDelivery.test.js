/*! Open Historia — simulated busy turns without timers or model calls. AGPL-3.0-or-later. */
import assert from "node:assert/strict";
import test from "node:test";
import { advisorDelivery, recoverableLetters, TURN_CHANGED, TURN_HELD } from "./advisorDelivery.js";
import { TURN_RUNNING_NOTE, beginSimulation, endSimulation } from "../AI/simulationStatus.js";
import { withAdvisorAutopilot, withAdvisorAutopilotKind } from "../AI/advisorAutopilot.js";

const game = withAdvisorAutopilot({ country: "Arcadia", round: 2, gameDate: "2020-03-01" }, true);
const turn = { country: game.country, round: 2, gameDate: game.gameDate, revision: 0, automatic: true, autopilot: true };
const offer = opts => advisorDelivery({ turn, readGame: async () => game, stillHere: () => true, ...opts });
test("transient busy simulation releases the same batch, without claiming the simulation or repeating successes", async () => {
    let owned = true;
    const history = [];
    const submit = offer({
        pause: async () => { owned = false; endSimulation(); },
        onWait: state => history.push(state),
    });
    beginSimulation();
    try {
        for (const kind of ["order","order","order","letter"]) await submit(kind, guard => {
            guard({ game });
            history.push(kind);
        });
    } finally { if (owned) endSimulation(); }
    assert.deepEqual(history, [true, false, "order", "order", "order", "letter"]);
});
test("a race at the final pre-write check retries only that operation", async () => {
    for (const kind of ["order", "letter"]) {
        let busy = false, writes = 0, attempts = 0;
        const submit = offer({ busy: () => busy, pause: async () => { busy = false; } });
        await submit(kind, guard => {
            if (++attempts === 1) busy = true;
            guard({ game });
            writes++;
        });
        assert.deepEqual([writes, attempts], [1, 2]);
    }
});
test("cancelled permission, changed campaign, seat, round or day cannot inherit a pending letter", async () => {
    for (const live of [
        { ...game, country: "Sylvia" }, { ...game, round: 3 }, { ...game, gameDate: "2020-03-02" },
        { ...game, playerControl: { revision: 2 } }, withAdvisorAutopilot(game, false),
        withAdvisorAutopilotKind(game, "diplomacy", false),
    ]) {
        const submit = offer({ readGame: async () => live });
        await assert.rejects(submit("letter", () => assert.fail()), { message: TURN_CHANGED });
    }
    let here = true;
    const submit = offer({ stillHere: () => here, busy: () => true, pause: async () => { here = false; } });
    await assert.rejects(submit("letter", () => assert.fail()), { message: TURN_CHANGED });
});
test("manual decisions remain available while autopilot is off, but don't outlive their turn", async () => {
    const manual = offer({ turn: { ...turn, automatic: false }, readGame: async () => withAdvisorAutopilot(game, false) });
    assert.equal(await manual("order", () => 1), 1);
    await assert.rejects(manual("letter", guard => guard({ game: { ...game, round: 3 } })), { message: TURN_CHANGED });
});
test("a held turn returns immediately and a long wait has a single time budget for all entries", async () => {
    let clock = 0;
    for (const held of [true,false]) {
        const submit = offer({ busy: () => true, held: () => held, pause: async () => { clock += 250; }, now: () => clock, timeout: 500 });
        for (const kind of ["order","letter"]) await assert.rejects(submit(kind, () => assert.fail()), { message: TURN_HELD });
        assert.equal(clock, held ? 0 : 500);
    }
});
test("never replay a possibly sent peace offer, statement or deal, or a non-busy refusal", async () => {
    for (const kind of ["peace","statement","deal","order","letter"]) {
        const message = ["order","letter"].includes(kind) ? "No permission" : TURN_RUNNING_NOTE;
        let calls = 0;
        await assert.rejects(offer({ turn: { ...turn, automatic: false, autopilot: false } })(kind, () => { calls++; throw Error(message); }), { message });
        assert.equal(calls, 1);
    }
});
test("a historical receipt can only recover its own unique, visibly unsent letter", () => {
    const to = ["North", "South"];
    const letter = { kind: "letter", to, text: "Welcome." };
    const refusal = { kind: "letter", to, ok: false, error: TURN_RUNNING_NOTE };
    const row = { role: "advisor", id: "advisor-reply-example", carriedOut: [refusal] };
    for (const error of [TURN_RUNNING_NOTE, TURN_CHANGED, TURN_HELD]) {
        assert.deepEqual(recoverableLetters({ ...row, carriedOut: [{ ...refusal, error }] }, [letter]),
            [{ index: 0, deed: { ...letter, terms: "" } }]);
    }
    for (const extra of [{ streaming: true }, { role: "user" }, { carryOutWaiting: [letter] },
        { carriedOut: [refusal,refusal] }, { carriedOut: [{ ...refusal, ok: true }] },
        { carriedOut: [{ ...refusal, to: ["North"] }] }, { carriedOut: [{ ...refusal, error: "Unknown" }] }])
        assert.deepEqual(recoverableLetters({ ...row, ...extra }, [letter]), []);
    assert.deepEqual(recoverableLetters(row, [letter,letter]), []);
    assert.deepEqual(recoverableLetters(row, [{ ...letter, kind: "peace" }]), []);
});

const clockRow = (round, fromDate, toDate) => ({
    mode: "clock", source: "native", round, fromDate, toDate, date: toDate,
});

test("delegated letters follow consecutive clock days, including the first day of a new period", async () => {
    const days = [
        [2, "2020-03-02", [clockRow(2, "2020-02-28", "2020-03-02")]],
        [3, "2020-03-02", [clockRow(3, "2020-03-01", "2020-03-02")]],
        [3, "2020-03-04", [clockRow(3, "2020-03-02", "2020-03-04"), clockRow(2, "2020-02-01", "2020-03-02")]],
    ];
    for (const [round, gameDate, history] of days) {
        const live = { ...game, round, gameDate };
        for (const autopilot of [true, false]) {
            const send = offer({ turn: { ...turn, autopilot }, readGame: async () => live, readClockHistory: () => history });
            assert.equal(await send("letter", guard => { guard({ game: live }); return 1; }), 1);
            for (const kind of ["order", "peace", "deal", "statement"]) {
                await assert.rejects(send(kind, assert.fail), { message: TURN_CHANGED });
            }
        }
        const direct = offer({ turn: { ...turn, automatic: false }, readGame: async () => live, readClockHistory: () => history });
        await assert.rejects(direct("letter", assert.fail), { message: TURN_CHANGED });
    }
});

test("a skip, a gap in history, a rewind or a change of authority cannot pass as a clock tick", async () => {
    const head = clockRow(3, "2020-03-02", "2020-03-03");
    const previous = clockRow(2, "2020-02-01", "2020-03-02");
    const today = { ...game, round: 3, gameDate: head.toDate };
    const history = [head, previous];
    for (const rows of [[], null, [head], [{ ...head, mode: "skip" }, previous],
        [head, { ...previous, source: "other" }], [head, { ...previous, round: 1 }],
        [head, { ...previous, toDate: "2020-03-01" }], [head, { ...previous, fromDate: "broken" }],
        [{ ...head, toDate: "2020-03-04" }, previous]]) {
        const send = offer({ readGame: async () => today, readClockHistory: () => rows });
        await assert.rejects(send("letter", assert.fail), { message: TURN_CHANGED });
    }
    for (const live of [{ ...today, country: "Farland" }, { ...today, humanCountries: ["Farland"] },
        { ...today, playerControl: { revision: 1 } }, { ...today, gameDate: "2020-02-29" },
        { ...today, gameDate: "2020-04-02" }, withAdvisorAutopilotKind(today, "diplomacy", false)]) {
        const send = offer({ readGame: async () => live, readClockHistory: () => history });
        await assert.rejects(send("letter", assert.fail), { message: TURN_CHANGED });
    }
    const send = offer({ readGame: async () => today, readClockHistory: () => history });
    await assert.rejects(send("letter", guard => guard({ game: withAdvisorAutopilot(today, false) })), { message: TURN_CHANGED });
});

test("the end of a busy wait cannot poison a later ready letter", async () => {
    let time = 0, busy = true;
    const send = offer({ busy: () => busy, now: () => time, pause: async ms => { time += ms; }, timeout: 500 });
    await assert.rejects(send("order", assert.fail), { message: TURN_HELD });
    busy = false;
    assert.equal(await send("letter", () => "sent"), "sent");
});
