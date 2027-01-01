/*! Open Historia — Country update indicator, AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { DAY_MS } from "../../runtime/continuousClock.js";
import { countryUpdate } from "./countryUpdate.js";

test("the Country countdown follows clock time and speed, freezes on pause and waits for midnight acceptance", () => {
    const clock = { enabled: true, running: true, speed: 1, hour: 12, minute: 0 };
    assert.equal(countryUpdate({ ...clock, enabled: false }), null);
    for (const speed of [1, 2, 3, 4]) {
        const half = countryUpdate({ ...clock, speed });
        assert.equal(half.time, "00:" + String(Math.ceil(DAY_MS[speed] / 2000)).padStart(2, "0"));
        assert.deepEqual(countryUpdate({ ...clock, speed, running: false }), { ...half, paused: true });
    }
    assert.equal(countryUpdate({ ...clock, hour: 23, minute: 59 }).time, "00:01");
    for (const key of ["waiting", "committing"]) {
        assert.deepEqual(countryUpdate({ ...clock, [key]: true }), { pending: true, paused: false, elapsed: 1440, time: "00:00" });
    }
});
