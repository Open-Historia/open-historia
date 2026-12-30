/*! Proposals name things, never game IDs. No writes in this module. */
import { manualBranches, takingCommand } from "../../runtime/commandTransfer.js";
import { nameKey } from "../../runtime/forces/parties.js";
import { normalizeForces } from "../../runtime/forces/state.js";
import { applyForcesOp, atWarWith } from "../../runtime/forces/ops.js";
import { fieldableTypes, troopTypesOf } from "../../runtime/forces/troopTypes.js";
import { industrialCampaign } from "../../runtime/industry.js";
import { parseArmyDraft } from "./advisorArmyDraft.js";

const key = value => String(value || "").normalize("NFC").trim().replace(/\s+/gu, " ").toLowerCase();
const one = (rows, name) => {
    const found = rows.filter(row => key(row.name) === key(name));
    if (found.length !== 1) throw new Error("Select an exact, unique name from your War Room.");
    return found[0];
};

const reject = () => { throw new Error("This army proposal is unavailable. Check your War Room."); };

export const armyReview = (world, game, raw, limits = {}) => {
    const draft = parseArmyDraft(raw);
    const player = game?.country;
    if (!draft || !player || game.humanCountries?.length || !world?.forces || world.activeInteractive) reject();
    const forces = normalizeForces(world.forces);
    const mine = row => nameKey(row.owner) === nameKey(player);
    const armies = forces.armies.filter(mine);
    const formations = forces.formations.filter(mine);
    const army = draft.army && one(armies, draft.army);
    if (draft.name && (draft.op === "renameUnit" ? formations : armies).some(row => key(row.name) === key(draft.name)))
        throw new Error("That name is already in use.");
    let chosen = army ? formations.filter(row => row.army === army.id) : [];
    let op;
    switch (draft.op) {
        case "organize":
        case "reinforce": {
            // Stable selection, independent of display order or viewport.
            const available = formations.filter(row => !row.army && !row.order && (!draft.kind || row.kind === draft.kind))
                .sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
            if (draft.count > available.length) throw new Error("Not enough unassigned formations without orders.");
            chosen = available.slice(0, draft.count);
            op = { op: "army", units: chosen.map(row => row.id), ...(army ? { army: army.id } : { name: draft.name, general: draft.general || "" }) };
            break;
        }
        case "rename":
        case "general":
            op = { op: "army", army: army.id, ...(draft.name ? { name: draft.name } : { general: draft.general }) };
            break;
        case "renameUnit": {
            const unit = one(formations, draft.unit);
            chosen = [unit];
            op = { op: "name", unit: unit.id, name: draft.name };
            break;
        }
        case "mode":
            op = { op: "mode", army: army.id, mode: draft.mode };
            break;
        case "hold":
            op = { op: "order", army: army.id, kind: "hold" };
            break;
        case "release":
            chosen = chosen.filter(row => row.order);
            if (!chosen.length) throw new Error("There are no current orders to cancel.");
            op = { op: "release", units: chosen.map(row => row.id) };
            break;
        case "disperse":
            op = { op: "disperse", army: army.id };
            break;
        case "callup": {
            if (!(limits.reserve >= draft.count)) throw new Error("The requested call-up exceeds the available reserve.");
            const type = draft.unitType && one(fieldableTypes(troopTypesOf(world.unitTypes), player), draft.unitType);
            chosen = [];
            op = { op: "callup", count: draft.count, ...(army && { destination: army.id }), ...(type ? { unitType: type.id } : {}) };
            break;
        }
        default: reject();
    }
    const result = applyForcesOp(forces, op, { separateBatches: industrialCampaign(world, game), player, date: game.gameDate, fieldable: limits.fieldable,
        men: limits.men, era: limits.era, unitTypes: world.unitTypes, atWar: atWarWith(world.wars, player) });
    if (result.error || !result.forces || (op.op === "callup" && result.called !== draft.count)) reject();
    const ids = new Set(chosen.map(row => row.id));
    if (op.op === "army" && op.units?.length) {
        const group = army?.id || result.army?.id;
        if (!group || result.forces.formations.filter(row => ids.has(row.id) && row.army === group).length !== ids.size) reject();
    }
    const updated = new Map(result.forces.formations.map(row => [row.id, row]));
    const preview = {
        draft, player, date: game.gameDate, round: game.round, actor: game.playerControl?.revision ?? 0,
        op, count: draft.count ?? chosen.length, armyName: army?.name, general: army?.general,
        takesCommand: Boolean(takingCommand(game, manualBranches(op)).game),
        names: chosen.slice(0, 6).map(row => row.name || row.kind),
        affected: chosen.map(row => [row.id, row.name, row.kind, row.unitType, row.army, row.mode, row.order, row.strength]),
        existingOrders: chosen.filter(row => row.order).length,
        replacedOrders: chosen.filter(row => row.order && row.order !== updated.get(row.id)?.order).length,
        // Joining an army can now execute its command. A changed order or
        // a ceasefire after review must invalidate the original proposal.
        ...(draft.op === "reinforce" ? { inherited: chosen.map(row => {
            const next = updated.get(row.id);
            return [next.order, next.mode];
        }) } : {}),
        ...(op.op === "callup" ? { reserve: limits.reserve, pending: forces.callups.filter(mine) } : {}),
    };
    return { preview, forces: result.forces };
};

export const applyReviewedArmy = (world, game, preview, limits) => {
    const fresh = armyReview(world, game, preview.draft, limits);
    if (JSON.stringify(fresh.preview) !== JSON.stringify(preview)) throw new Error("The army has changed. Review it again.");
    return { ...world, forces: fresh.forces };
};

// An order confirmed here is a player's order just like one drawn in the
// War Room. Commit its change of command and the order together.
export const reviewedArmyPatch = (world, game, preview, limits) => ({
    world: applyReviewedArmy(world, game, preview, limits),
    ...takingCommand(game, manualBranches(preview.op)),
});
