/*! Open Historia — the same production warnings at both ends of a requisition. AGPL-3.0-or-later. */
import { uiString as t } from "../../runtime/translator.js";
import { rateLabel } from "./countryAccounts.js";

export function staffedShare(line) {
    if (!line.required) return "—";
    const percent = Math.round(line.ratio * 1000) / 10;
    if (line.filled && !percent) return "<" + rateLabel(.1);
    if (percent === 100 && line.filled < line.required) return "<" + rateLabel(100);
    return rateLabel(percent);
}

export function staffOf(receipt, group) {
    return receipt.staffing?.lines[group === "sea" ? "docks" : group === "civil" ? "civil" : "military"];
}

// A line without an estimated date may lack inputs even while other
// branches are operating. A deliberate stop always takes precedence.
export function productionHold(site, receipt, group) {
    if (!site.state.pace || (group === "air" && !site.state.airShare) ||
        (group === "land" && site.air && site.state.airShare === 100)) return t("Paused");
    if (group === "sea" && !site.port) return t("No available port");
    const workers = staffOf(receipt, group);
    if (workers && Math.round(Math.round(site.speed * site.state.pace / 100) * workers.ratio) === 0 && workers.ratio < 1) {
        return t("No workers available");
    }
    const fields = group === "land" ? ["gear", "vehicles"] : [group];
    if (!fields.some(key => receipt.work[key]) &&
        (receipt.limited.length || fields.some(key => receipt.delays?.[key]?.idle >= 100))) return t("Shortfall");
    return receipt.cost ? "" : t("Waiting");
}
