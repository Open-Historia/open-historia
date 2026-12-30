/*! Open Historia — bounded, player-reviewed War Room operations. AGPL-3.0-or-later. */
import { LAND_KINDS } from "../../runtime/forces/constants.js";
import { MODES } from "../../runtime/forces/state.js";
import { extractFencedJson } from "./advisorBlocks.js";

// i18n-ignore: wire fields, with ? denoting an optional entry.
const fields = {
    organize: ["name", "count", "kind?", "general?"],
    reinforce: ["army", "count", "kind?"],
    rename: ["army", "name"],
    general: ["army", "general"],
    renameUnit: ["unit", "name"],
    mode: ["army", "mode"],
    border: ["country", "count?"],
    hold: ["army"],
    release: ["army"],
    disperse: ["army"],
    callup: ["count", "unitType?", "army?"],
};
export const parseArmyDraft = value => {
    if (!value || typeof value !== "object" || Array.isArray(value) || typeof value.op !== "string"
        || !Object.hasOwn(fields, value.op)) return null;
    const draft = { op: value.op };
    for (const spec of fields[value.op]) {
        const key = spec.replace(/\?$/, "");
        if (!Object.hasOwn(value, key) && spec.endsWith("?")) continue;
        const field = value[key];
        if (key === "count") {
            if (!Number.isSafeInteger(field) || field <= 0 || field > 2000) return null;
            draft[key] = field;
        } else {
            if (typeof field !== "string" || !field.trim() || field.length > 80 || /[\r\n`]/u.test(field)) return null;
            const text = field.trim().replace(/\s+/gu, " ");
            if (key === "mode" && !MODES.includes(text)) return null;
            if (key === "kind" && !LAND_KINDS.includes(text)) return null;
            draft[key] = text;
        }
    }
    return Object.keys(value).every(key => Object.hasOwn(draft, key)) ? draft : null;
};

export const extractArmyDraft = (text, streaming) => {
    let rest = text;
    let found = false;
    let problem = false;
    const orders = [];
    while (true) {
        const block = extractFencedJson(rest, "armydraft", { streaming });
        if (block.rest === rest) break;
        rest = block.rest;
        if (found || block.reason || !Array.isArray(block.json) || !block.json.length || block.json.length > 4) problem = true;
        else for (const raw of block.json) {
            const order = parseArmyDraft(raw);
            if (!order || orders.some(item => JSON.stringify(item) === JSON.stringify(order))) problem = true;
            else orders.push(order);
        }
        found = true;
    }
    const incomplete = /(?:^|\r?\n)[ \t]{0,3}```armydraft[ \t]*(?:\r?\n[\s\S]*|$)/;
    if (incomplete.test(rest)) {
        rest = rest.replace(incomplete, "");
        problem = true;
    }
    return { rest, ...(streaming ? {} : problem ? { armyProblem: true } : orders.length ? { armyDrafts: orders } : {}) };
};
