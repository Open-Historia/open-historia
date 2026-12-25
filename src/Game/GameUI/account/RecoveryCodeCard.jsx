/*! Open Historia — the recovery code, shown once, to be saved © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Everything a player syncs is encrypted with a key only their devices hold
// (account/crypto.js). Their password opens it; if the password is forgotten,
// only this code can, and the server never had either. So the code is shown
// once, as it is made, and the card cannot be put away until the player says
// it is saved. Copy and Download are the two ways to keep it; the file says
// what the code is (accountWords.js recoveryFileText) and saves through the
// one door every build has (Game/AI/telemetry.js downloadFile).

import React, { useState } from "react";
import { downloadFile } from "../../AI/telemetry.js";
import { copyToClipboard } from "../../../runtime/clipboard.js";
import { ACCENT, button, card, errorText, heading, lead, note, primary, row } from "./accountStyles.js";
import { recoveryFileText } from "./accountWords.js";

export const RecoveryCodeCard = ({ code, email = "", onDone }) => {
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState("");

  const copy = async () => {
    setFailed("");
    const ok = await copyToClipboard(code);
    setCopied(ok);
    if (!ok) setFailed("copy");
  };
  const download = async () => {
    setFailed("");
    try {
      await downloadFile("open-historia-recovery-code.txt", recoveryFileText(code, { email }), "text/plain");
    } catch {
      setFailed("download");
    }
  };

  return (
    <section aria-labelledby="oh-recovery-code-heading" style={{ ...card, borderColor: "color-mix(in srgb, var(--oh-ui-accent, #2bc1f3) 45%, transparent)" }}>
      <h3 id="oh-recovery-code-heading" style={heading}>Your recovery code</h3>
      <p style={lead}>
        If you forget your password, this code is the only way to open what you sync. It is shown only now: save it somewhere safe, away from the devices you play on.
      </p>
      <div
        data-no-translate=""
        style={{
          background: "var(--oh-grey-selected, rgba(0,0,0,0.42))",
          border: "1px solid rgba(255,255,255,0.14)",
          borderRadius: "12px",
          color: "#fff",
          fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
          fontSize: "clamp(1rem, 4.6vw, 1.4rem)",
          fontWeight: 700,
          letterSpacing: "0.06em",
          lineHeight: 1.6,
          overflowWrap: "anywhere",
          padding: "0.9rem 1rem",
          textAlign: "center",
          userSelect: "all",
        }}
      >
        {code}
      </div>
      <div style={{ ...row, marginTop: "0.8rem" }}>
        <button className="oh-tap-row" onClick={copy} style={button} type="button">{copied ? "Copied" : "Copy"}</button>
        <button className="oh-tap-row" onClick={download} style={button} type="button">Download</button>
      </div>
      {failed === "copy" && <p role="alert" style={errorText}>The code could not be copied. Select it and copy it by hand, or download it.</p>}
      {failed === "download" && <p role="alert" style={errorText}>The file could not be saved. Copy the code instead.</p>}
      <label className="oh-tap-row" style={{ alignItems: "center", color: "rgba(255,255,255,0.86)", cursor: "pointer", display: "flex", fontSize: "0.86rem", gap: "0.6rem", marginTop: "1rem" }}>
        <input checked={saved} onChange={(event) => setSaved(event.target.checked)} style={{ accentColor: ACCENT, height: "1.1rem", width: "1.1rem" }} type="checkbox" />
        <span>I have saved my recovery code somewhere safe</span>
      </label>
      <div style={{ ...row, marginTop: "0.9rem" }}>
        <button className="oh-tap-row" disabled={!saved} onClick={onDone} style={{ ...primary, opacity: saved ? 1 : 0.5, cursor: saved ? "pointer" : "not-allowed" }} type="button">Done</button>
      </div>
      <p style={note}>Open Historia cannot show it again or make it for you later. You can make a new one in Account, which stops this one working.</p>
    </section>
  );
};

export default RecoveryCodeCard;
