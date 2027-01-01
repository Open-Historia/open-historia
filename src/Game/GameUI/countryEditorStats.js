/*! Open Historia — Country Editor: what a Save writes © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
import { flattenStatSheetRows, readCustomStatNumber, readCompositionValue, NATIONAL_NATIVE_METRICS } from "../../runtime/statIndexDefinitions.js";
import { resolveNationalStatReading } from "../../runtime/statsMetricBindings.js";
import { isModernDayEconomy } from "../../runtime/modernDayEconomy.js";
import { budgetBalanceFromRevenue, modernDayFinanceView, writeModernDayCash } from "../../runtime/modernDayFinance.js";
import { parseTreasuryMajorInput } from "../../runtime/nationalTreasuryView.js";
import { isSharedGame } from "../../runtime/humanPolities.js";

// The Country Editor (Cheats) loads a country's sheet into a form once, and a
// turn may change the country while the form is open. A Save therefore writes
// only what the player changed since the form loaded: writing every field put
// back the stability, leader and party the turn had just moved.

export const editorNumber = (value, { min = -Infinity, max = Infinity, label = "Value" } = {}) => {
    if (value === "" || value === null || value === undefined) return null;
    const number = Number(value);
    if (!Number.isFinite(number)) throw new Error(`${label} must be a number.`);
    if (number < min || number > max) throw new Error(`${label} must be between ${min} and ${max}.`);
    return number;
};

// The form keys whose value differs from the one the form loaded with.
export const changedEditorFields = (form = {}, loaded = {}) => {
    const keys = new Set([...Object.keys(form ?? {}), ...Object.keys(loaded ?? {})]);
    return new Set([...keys].filter((key) => String(form?.[key] ?? "") !== String(loaded?.[key] ?? "")));
};

// Whether a structured editor state (the Political World form) was edited.
export const editorStateChanged = (current, loaded) => JSON.stringify(current ?? null) !== JSON.stringify(loaded ?? null);

// Only the shipped campaign has a national baseline before any territorial
// assessment. Never unlock another scenario, a missing sheet or a projection.
export const modernEditor = (world, country, game, scenarioId, definition) => {
    const sheet = world?.countryStats?.[country];
    if (definition?.custom !== false || !isModernDayEconomy(world, { game, scenarioId, custom: definition.custom }) ||
        !(sheet?.population?.total > 0) || !(sheet.economy?.gdp > 0) || sheet.customStats ||
        sheet.continuity?.progressionBlocked) return null;
    const view = modernDayFinanceView(world, country, game.gameDate, undefined, game.country);
    const ownCash = game.country === country && !isSharedGame(game) && view?.canEditCash;
    return {
        balancePercent: view?.balancePercent,
        ...(ownCash ? { cash: countryEditorTreasuryText({ status: "opening", asOfDate: game.gameDate, liquidCashMinor: view.cashMinor }, game.gameDate) } : {}),
    };
};

// Reproduce an explicit percentage in the displayed unit, leaving untouched
// native values alone even when other fields were changed in the same form.
export const patchRevenueBalance = (world, country, date, patch, host = country) => {
    if (patch?.economy?.budgetBalance == null) return;
    const sheet = world.countryStats[country];
    const adjusted = { ...sheet, economy: { ...sheet.economy, ...patch.economy, budgetBalance: sheet.economy.budgetBalance } };
    // A foreign investment and its local tax need both national accounts
    // when the displayed share of revenue is converted back to a GDP share.
    const view = modernDayFinanceView({ ...world, countryStats: { ...world.countryStats, [country]: adjusted } }, country, date, undefined, host);
    if (!view) throw new Error("The scenario Statistics definition changed while this editor was open. Reload before editing statistics.");
    patch.economy.budgetBalance = budgetBalanceFromRevenue(view, patch.economy.budgetBalance);
};

export const patchCash = (world, country, game, scenarioId, definition, text) => {
    if (modernEditor(world, country, game, scenarioId, definition)?.cash == null)
        throw new Error("This treasury cannot be edited.");
    writeModernDayCash(world, country, parseTreasuryMajorInput(text), game.gameDate);
};

const INDEX_FIELDS = [
    ["sovereignty", "Sovereignty"],
    ["foodAutonomy", "Food autonomy"],
    ["energyAutonomy", "Energy autonomy"],
    ["economicIndependence", "Economic independence"],
    ["internalSecurity", "Internal security"],
    ["internationalReputation", "International reputation"],
];

const SECTOR_FIELDS = [
    ["agriculture", "Agriculture share"],
    ["industry", "Industry share"],
    ["services", "Services share"],
];

const actorLeaderName =(actor) => {
    const leader = actor?.government?.headOfGovernment || actor?.government?.headOfState || actor?.leader;
    if (!leader) return "";
    return String(typeof leader === "string" ? leader : leader?.name || "").trim();
};

// The stat-sheet patch a Save writes, from the fields in `changed` only; the
// government form and leader come from `politicalActor`, passed only when the
// political form was edited. A field left blank is not written. Null when
// there is nothing to write.
export const countryStatPatchFromForm = ({ form = {}, changed = new Set(), politicalActor = null } = {}) => {
    const number = (key, bounds) => (changed.has(key) ? editorNumber(form[key], bounds) : null);
    const text = (key) => (changed.has(key) ? String(form[key] ?? "").trim() : "");

    const populationM = number("populationM", { min: 0.001, max: 20000, label: "Population (millions)" });
    const gdpB = number("gdpB", { min: 0.001, max: 1000000, label: "GDP (billions)" });
    const stability = number("stability", { min: 0, max: 100, label: "Stability" });
    const economy = {};
    const gdpGrowth = number("gdpGrowth", { min: -1000, max: 1000, label: "GDP growth" });
    const annualGrowthRate = number("annualGrowthRate", { min: -20, max: 20, label: "Annual population growth" });
    if (changed.has("annualGrowthRate") && annualGrowthRate === null) {
        throw new Error("An established annual population growth rate cannot be cleared here.");
    }
    const inflation = number("inflation", { min: -1000, max: 1000, label: "Inflation" });
    const unemployment = number("unemployment", { min: 0, max: 100, label: "Unemployment" });
    const publicDebt = number("publicDebt", { min: 0, max: 1000, label: "Public debt" });
    const budgetBalance = number("budgetBalance", { min: -1000, max: 1000, label: "Budget balance" });
    if (gdpB != null) economy.gdp = Math.round(gdpB * 1e9);
    if (gdpGrowth != null) economy.gdpGrowth = gdpGrowth;
    if (inflation != null) economy.inflation = inflation;
    if (unemployment != null) economy.unemployment = unemployment;
    if (publicDebt != null) economy.publicDebt = publicDebt;
    if (budgetBalance != null) economy.budgetBalance = budgetBalance;
    if (text("currency")) economy.currency = text("currency");

    const indices = {};
    for (const [key, label] of INDEX_FIELDS) {
        const value = number(key, { min: 0, max: 100, label });
        if (value != null) indices[key] = value;
    }

    // The three shares move together (the form rebalances the other two), so
    // a change to any of them writes all three.
    let gdpBreakdown = null;
    if (SECTOR_FIELDS.some(([key]) => changed.has(key))) {
        const shares = SECTOR_FIELDS.map(([key, label]) => editorNumber(form[key], { min: 0, max: 100, label }));
        if (shares.some((value) => value != null)) {
            if (shares.some((value) => value == null)) throw new Error("Set all three GDP-sector shares together.");
            gdpBreakdown = { agriculture: shares[0], industry: shares[1], services: shares[2] };
        }
    }

    const government = String(politicalActor?.government?.form ?? "").trim();
    const leader = politicalActor ? actorLeaderName(politicalActor) : "";

    const patch = {
        ...(text("capital") ? { capital: text("capital") } : {}),
        ...(text("continent") ? { continent: text("continent") } : {}),
        ...(government ? { government } : {}),
        ...(leader ? { leader } : {}),
        ...(stability == null ? {} : { stability }),
        ...(Object.keys(indices).length ? { indices } : {}),
        ...(populationM == null && annualGrowthRate == null ? {} : { population: {
            ...(populationM == null ? {} : { total: Math.round(populationM * 1e6) }),
            ...(annualGrowthRate == null ? {} : { annualGrowthRate }),
        } }),
        ...(Object.keys(economy).length ? { economy } : {}),
        ...(gdpBreakdown ? { gdpBreakdown } : {}),
    };
    return Object.keys(patch).length ? patch : null;
};

// The scenario definition is a presentation contract: independently authored
// rows own customStats; native-bound rows display and edit the existing owner.
// Context-owned capabilities have a separate, validated editor above this form.
// Calculated readings and fiscal ledger cash are never independent stat writes.
export const countryNativeStatEditBlocker = (stat, sheet) => {
    if (!stat?.nativeMetric) return "";
    const native = NATIONAL_NATIVE_METRICS[stat.nativeMetric];
    if (!native) return "Invalid native statistic binding.";
    if (resolveNationalStatReading(stat, sheet).status === "review-required")
        return "Review the conflicting statistic source in Statistics before editing this reading.";
    if (stat.nativeMetric === "treasuryCash") return "Treasury cash is owned by the financial ledger. A native cash adjustment is required.";
    if (native.presentationOnly || native.ownerMetric || stat.nativeMetric === "gdpPerCapita")
        return "Calculated or separately owned native reading; not independently editable here.";
    if (["gdp", "totalPopulation"].includes(stat.nativeMetric) && sheet?.territorialScope !== "nonterritorial" &&
        !(Array.isArray(sheet?.territorialComponents) && sheet.territorialComponents.length))
        return "Assess the native territorial baseline before editing this aggregate.";
    return "";
};

// Use exact minor-unit text for the private Treasury display; never coerce a
// potentially large ledger amount through a floating-point Number.
export const countryEditorTreasuryText = (view, date) => {
    if (!["opening", "settled"].includes(view?.status) || view.asOfDate !== date) return "";
    const minor = view.liquidCashMinor;
    if (!(typeof minor === "number" && Number.isSafeInteger(minor) && minor >= 0) &&
        !(typeof minor === "string" && /^(?:0|[1-9][0-9]{0,29})$/.test(minor))) return "";
    const exact = BigInt(minor);
    return String(exact / 100n) + "." + String(exact % 100n).padStart(2, "0");
};

export const compositionEditorKey=(metric,category)=>"composition:"+metric+":"+category;
export const countryCustomStatFormFromSheet = ({
    sheet = null, definition = null, liveIntelligence = null, treasuryCash = "",
} = {}) => {
    if (!definition?.custom) return {};
    return Object.fromEntries(flattenStatSheetRows(definition).flatMap(stat => {
        const { key, kind, composition, nativeMetric } = stat;
        if(["intelligenceService","militaryPower","militaryReadiness"].includes(nativeMetric))return [];
        if (nativeMetric === "treasuryCash") return [[key, treasuryCash]];
        if (nativeMetric) {
            const reading = resolveNationalStatReading(stat, sheet);
            return [[key, reading.status === "ready" ? String(reading.value) : ""]];
        }
        if(kind==="composition"){
            const reading=readCompositionValue(sheet?.customStats?.[key],composition);
            if(composition.mode==="dynamic")return [[compositionEditorKey(key,"dynamic"),reading?Object.entries(reading.shares).map(([label,bps])=>label+": "+bps/100).join("\n"):""]];
            return composition.categories.map(c=>[compositionEditorKey(key,c.key),reading?String(reading.shares[c.key]/100):""]);
        }
        const source = key === "intelligenceService" && Number.isFinite(liveIntelligence)
            ? liveIntelligence : readCustomStatNumber(sheet?.customStats?.[key]);
        return [[key, source == null ? "" : String(source)]];
    }));
};

// Fail closed for clearing a recorded stat: the native merge contract supports
// sparse numeric patches, NOT deletion. Never claim success for an erased field.
// The caller writes an explicit live intelligence rating to its own native
// ledger, not to a customStats duplicate the player cannot see.
export const countryCustomStatEditFromForm = ({
    form = {}, loaded = {}, definition = null, liveIntelligence = null, sheet = null,
} = {}) => {
    if (!definition?.custom) return { patch: null, intelligenceRating: null };
    const changed = changedEditorFields(form, loaded);
    const customStats = {};
    const nativePatch = {};
    let intelligenceRating = null;
    for (const stat of flattenStatSheetRows(definition)) {
        if(["intelligenceService","militaryPower","militaryReadiness"].includes(stat.nativeMetric))continue;
        if (stat.nativeMetric) {
            if (!changed.has(stat.key)) continue;
            const reason = countryNativeStatEditBlocker(stat, sheet);
            if (reason) throw new Error(stat.label + ": " + reason);
            const reading = resolveNationalStatReading(stat, sheet);
            const current = reading.status === "ready" ? String(reading.value) : "";
            if (current !== String(loaded[stat.key] ?? ""))
                throw new Error(stat.label + " changed while this editor was open. Reload and try again.");
            const native = NATIONAL_NATIVE_METRICS[stat.nativeMetric];
            const value = editorNumber(form[stat.key], {
                min: Math.max(native.minimum ?? -Infinity, stat.minimum ?? -Infinity),
                max: Math.min(native.maximum ?? Infinity, stat.maximum ?? Infinity), label: stat.label,
            });
            if (value === null) throw new Error(stat.label + " cannot be cleared here; enter an explicit number.");
            if (["gdp", "totalPopulation"].includes(stat.nativeMetric) &&
                (!Number.isSafeInteger(value) || (sheet?.territorialComponents?.length && value <= 0)))
                throw new Error(stat.label + " requires a valid whole-unit aggregate (positive for mapped territories).");
            if (native.kind === "index" && !Number.isInteger(value)) throw new Error(stat.label + " requires a whole-number index.");
            const decimals = stat.nativeMetric === "annualPopulationGrowth" ? Math.min(stat.decimals, 4) : stat.decimals;
            if (Math.abs(value - Number(value.toFixed(decimals))) > 1e-8)
                throw new Error(stat.label + " supports at most " + decimals + " decimal place(s).");
            const [root, field] = native.path;
            const target = field === undefined ? nativePatch : (nativePatch[root] ??= {});
            const key = field ?? root;
            if (Object.hasOwn(target, key) && target[key] !== value) throw new Error("Conflicting edits to native " + stat.nativeMetric + ".");
            target[key] = value;
            continue;
        }
        if(stat.kind==="composition"){
            if(stat.composition.mode==="dynamic"){
                const field=compositionEditorKey(stat.key,"dynamic");
                if(!changed.has(field))continue;
                const entries=String(form[field]??"").split(/\r?\n/).map(line=>line.trim()).filter(Boolean).map(line=>{
                    const match=/^(.+):\s*(\d{1,3}(?:\.\d{1,2})?)$/.exec(line);
                    if(!match)throw new Error(stat.label+" requires one category: percentage per line.");
                    return [match[1].trim(),Math.round(Number(match[2])*100)];
                });
                if(new Set(entries.map(([key])=>key)).size!==entries.length)throw new Error(stat.label+" contains duplicate categories.");
                const reading=readCompositionValue({kind:"composition",mode:"dynamic",shares:Object.fromEntries(entries)},stat.composition);
                if(!reading)throw new Error(stat.label+" requires a complete 100% composition, including Other, within its category limit.");
                customStats[stat.key]=reading;continue;
            }
            const fields=stat.composition.categories.map(c=>[c.key,compositionEditorKey(stat.key,c.key)]);
            if(!fields.some(([,field])=>changed.has(field)))continue;
            const shares=Object.fromEntries(fields.map(([key,field])=>{
                const raw=String(form[field]??"").trim();
                if(!/^(?:\d{1,3})(?:\.\d{1,2})?$/.test(raw))throw new Error(stat.label+" requires every share as a percentage with up to two decimals.");
                return [key,Math.round(Number(raw)*100)];
            }));
            const reading=readCompositionValue({kind:"composition",shares},stat.composition);
            if(!reading)throw new Error(stat.label+" shares must sum to exactly 100%.");
            customStats[stat.key]=reading;
            continue;
        }
        if (!changed.has(stat.key)) continue;
        const raw = form?.[stat.key];
        if (raw === "" || raw == null) {
            throw new Error(`${stat.label} cannot be cleared here; only explicit numeric changes can be saved.`);
        }
        const min = Number.isFinite(stat.minimum) ? stat.minimum : -Infinity;
        const max = Number.isFinite(stat.maximum) ? stat.maximum : Infinity;
        const value = editorNumber(raw, { min, max, label: stat.label });
        // Respect the scenario author's precision without silently rounding
        // the user's entered value to a different figure.
        if (Math.abs(value - Number(value.toFixed(stat.decimals))) > 1e-8) {
            throw new Error(`${stat.label} supports at most ${stat.decimals} decimal place(s).`);
        }
        if (stat.key === "intelligenceService" && Number.isFinite(liveIntelligence)) {
            intelligenceRating = value;
        } else {
            customStats[stat.key] = value;
        }
    }
    return {
        patch: Object.keys(nativePatch).length || Object.keys(customStats).length
            ? { ...nativePatch, ...(Object.keys(customStats).length ? { customStats } : {}) } : null,
        intelligenceRating,
    };
};
