/*! Open Historia — confirm the actual flag and the map swatch. AGPL-3.0-or-later. */
import React, { useState } from "react";
import { drawableFlag } from "../../runtime/flagDoor.js";
import { bundledFlagUrl } from "../../runtime/countryFlags.js";
import { polityDisplayName } from "../../runtime/polityNames.js";
import { translateNow, uiString as t } from "../../runtime/translator.js";

const button = { background: "transparent", cursor: "pointer", font: "inherit", borderRadius: 7,
  padding: ".42rem .65rem", color: "inherit", border: "1px solid var(--oh-grey-border, #60788d)" };
const swatch = { width: 15, height: 15, flexShrink: 0, borderRadius: 4, border: "1px solid #ffffff65" };

export function AdvisorFlagReview({ draft, receipt, onReview }) {
  const [preview, show] = useState(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const run = async () => {
    if (busy || receipt) return;
    setBusy(true);
    setFailed(false);
    try {
      const result = await onReview(preview);
      if (!preview && !result?.choice) throw new Error();
      show(result);
    } catch {
      show(null);
      setFailed(true);
    } finally { setBusy(false); }
  };
  const key = preview?.choice?.country || draft.country;
  const name = polityDisplayName(key) || key;
  const choice = preview?.choice?.after, old = preview?.choice?.before.color;
  const { flag: candidate } = choice ?? {};
  return <section data-no-translate="" data-oh-flag-review="" style={{ display: "grid", gap: ".55rem", marginTop: ".65rem",
    padding: ".72rem", borderRadius: 10, border: "1px solid var(--oh-grey-border, #42566a)", fontSize: ".8rem", overflowWrap: "anywhere" }}>
    <strong>{t("National flag")} · {translateNow(name) || name}</strong>
    {receipt ? <span role="status">{t("Flag and map color updated.")}</span> : <>
      {choice && <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: ".7rem" }}>
        <img alt={name} src={bundledFlagUrl(drawableFlag(candidate))} style={{ width: "6rem", maxWidth: "100%", height: "4rem",
          objectFit: "contain", border: "1px solid #ffffff30" }} />
        <div style={{ display: "grid", gap: ".25rem" }}>
          <span>{t(preview.created ? "New design" : "Existing flag")}</span>
          <span style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: ".28rem" }}>
            {t("Map color")}
            {Array.isArray(old) && <><i style={{ ...swatch, backgroundColor: "rgb(" + old.join(",") + ")" }} />→</>}
            <i style={{ ...swatch, backgroundColor: "rgb(" + choice.color.join(",") + ")" }}/>
            <code>#{choice.color.map(v => v.toString(16).padStart(2, "0")).join("").toUpperCase()}</code>
          </span>
        </div>
      </div>}
      {failed && <span role="alert">{t("Could not verify this flag. Check the country and preview it again.")}</span>}
      <div style={{ display: "flex", flexWrap: "wrap", gap: ".38rem" }}>
        <button type="button" className="oh-tap" data-oh-flag-apply={choice ? "confirm" : "preview"}
          disabled={busy} style={choice ? { ...button, background: "#244a61", color: "#edf7ff" } : button} onClick={run}>
          {busy ? "…" : t(choice ? "Apply flag and map color" : "Preview flag")}
        </button>
        {choice && <button type="button" className="oh-tap" style={button} disabled={busy} onClick={() => show(null)}>{t("Cancel")}</button>}
      </div>
    </>}
  </section>;
}
