/*! Open Historia — manual War Room review. AGPL-3.0-or-later. */
import React, { useState } from "react";
import { uiString } from "../../runtime/translator.js";

const titles = {
    border: "Border plan", organize: "Form an army", reinforce: "Add divisions", rename: "Rename army", general: "Assign general",
    renameUnit: "Rename division", mode: "Change army mode", hold: "Hold position", release: "Cancel current orders",
    disperse: "Disband army group", callup: "Request call-up",
};
const modes = { ease: "At ease", station: "Station", defend: "Defend", attack: "Attack", conquer: "Conquer" };
const kinds = { infantry: "Infantry", armor: "Armor", artillery: "Artillery", garrison: "Garrison" };
const button = {
    background: "transparent", color: "inherit", cursor: "pointer", border: "1px solid currentColor",
    borderRadius: ".35rem", padding: ".35rem .7rem", font: "inherit", fontWeight: 600,
};

export const AdvisorArmyReview = ({ draft, receipt, onReview }) => {
    const [preview, setPreview] = useState(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const run = async () => {
        if (receipt || busy) return;
        setBusy(true);
        setError("");
        try {
            setPreview(await onReview(preview));
        } catch (reason) {
            setPreview(null);
            setError(reason?.message || "This army proposal is unavailable. Check your War Room.");
        } finally {
            setBusy(false);
        }
    };
    const mode = draft.mode && uiString(modes[draft.mode]);
    const subtitle = [draft.country || draft.army || draft.unit, draft.name || mode].filter(Boolean).join(" → ");
    const kind = draft.kind && uiString(kinds[draft.kind]);
    return <section data-oh-part="advisor.armyReview" data-no-translate style={{
        display: "grid", gap: ".4rem", padding: ".72rem .8rem", marginTop: ".65rem",
        border: "1px solid #799ab45c", borderRadius: ".5rem", background: "#799ab412",
        fontSize: ".8rem", lineHeight: 1.4, overflowWrap: "anywhere",
    }}>
        <strong style={{ fontSize: ".86rem" }}>{uiString(titles[draft.op])}</strong>
        {subtitle && <span>{subtitle}</span>}
        {draft.general && <span>{uiString("General")} · {draft.general}</span>}
        {(draft.count || preview || receipt?.count != null) && <span>
            {uiString("Formations")} · {draft.count ?? preview?.count ?? receipt?.count}
            {(kind || draft.unitType) && " · " + (kind || draft.unitType)}
        </span>}
        {draft.op === "disperse" && <span>{uiString("Divisions will remain on the map.")}</span>}
        {receipt ? <span role="status" style={{ color: receipt.status === "done" ? "#86efac" : "#fcd88d" }}>
            {uiString(receipt.status !== "done" ? "Check progress in the War Room."
                : draft.op === "callup" ? "Call-up requested. Divisions arrive over time." : "Recorded in the War Room.")}
            {receipt.date && " · " + receipt.date}
        </span> : <>
            {preview && <>
                <span style={{ opacity: .8 }}>{uiString(preview.player)} · {preview.date}</span>
                {preview.names.length > 0 && <span>{preview.names.join(", ")}{preview.count > preview.names.length && " …"}</span>}
                {preview.reserve != null && <span>{uiString("Available reserve")} · {preview.reserve} → {preview.reserve - preview.count}</span>}
                {preview.existingOrders > 0 && <span>{uiString("Formations with orders")} · {preview.existingOrders}</span>}
                {preview.takesCommand && <strong style={{ color: "#fcd88d" }}>
                    {uiString("Confirming this order returns control of the army to you.")}
                </strong>}
                {preview.replacedOrders > 0 && <strong style={{ color: "#fcd88d" }}>
                    {uiString("Formations that will leave their current orders")} · {preview.replacedOrders}
                </strong>}
            </>}
            {error && <span role="alert" style={{ color: "#fca5a5" }}>{uiString(error)}</span>}
            <div style={{ display: "flex", flexWrap: "wrap", gap: ".45rem" }}>
                <button type="button" disabled={busy} onClick={run} data-oh-part="advisor.armyApprove"
                    style={{ ...button, background: "#244a61", color: "#edf7ff", borderColor: "#749bb4" }}>
                    {uiString(draft.op === "border" ? "Open the War Room" : preview ? "Confirm order" : "Review formations")}
                </button>
                {preview && <button type="button" disabled={busy} onClick={() => setPreview(null)} style={button}>{uiString("Back")}</button>}
            </div>
        </>}
    </section>;
};
