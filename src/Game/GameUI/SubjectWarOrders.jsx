/*! Open Historia — orders in a subject's diplomatic chat. AGPL-3.0-or-later. */
import React from "react";
import { translateNow, uiString } from "../../runtime/translator.js";
import { TURN_RUNNING_NOTE } from "../AI/simulationStatus.js";
import { useTurnRunning } from "./useTurnRunning.js";

const row = { display: "flex", flexWrap: "wrap", alignItems: "center", gap: ".4rem" };
const button = {
  color: "#e5ecf2", background: "#243444", border: "1px solid #435668", borderRadius: "8px",
  padding: ".42rem .7rem", font: "inherit", fontWeight: 650, cursor: "pointer", overflowWrap: "anywhere",
};
const order = { ...button, background: "#422f1f", borderColor: "#936836", color: "#ffda99" };

export const SubjectWarOrders = ({ current, review, busy, error, onOpen, onConfirm, onCancel, onSend }) => {
  const running = useTurnRunning();
  const disabled = busy || running;
  const changed = review && (review.target !== current.target ||
    review.choices.some((war) => !current.choices.some((item) => item.review === war.review)));
  return (
    <div style={{ font: "500 .78rem/1.45 sans-serif", color: "#b1c1cf", marginBottom: ".5rem", maxHeight: "31vh", overflow: "auto", overflowWrap: "anywhere" }}>
      {current.joined.map((war) => (
        <div key={war.id} data-oh-part="diplomacy.directWarJoined" role="status" style={{ color: "#92d9b8" }}>
          {uiString("On your side in {{war}}", { war: translateNow(war.title) || war.enemies.map(translateNow).join(", ") })}
        </div>
      ))}
      {!current.choices.length && !current.joined.length && uiString("No active war to join.")}
      {!review && current.choices.length > 0 && (
        <button type="button" className="oh-tap" style={order} disabled={disabled} onClick={onOpen} data-oh-part="diplomacy.directWar">
          {uiString("Order to join war")}
        </button>
      )}
      {review && (
        <div data-oh-part="diplomacy.directWarReview" style={{ display: "grid", gap: ".5rem", padding: ".6rem", background: "#151f2a", borderRadius: "10px" }}>
          {review.choices.length > 0 && !changed && (
            <strong style={{ color: "#f1f5f9" }}>{uiString("Confirm to bring {{country}} into the war immediately.", { country: translateNow(review.target) })}</strong>
          )}
          {!changed && review.choices.map((war) => (
            <div key={war.id} style={{ ...row, justifyContent: "space-between" }}>
              <div style={{ flex: "1 1 11rem" }}>
                <strong style={{ color: "#f1f5f9" }}>{war.title}</strong>
                <div>{uiString("Against {{countries}}", { countries: war.enemies.map(translateNow).join(", ") })}</div>
              </div>
              <button type="button" className="oh-tap" data-oh-part="diplomacy.confirmWar" data-war={war.id}
                disabled={disabled} style={order} onClick={() => onConfirm(war)}>{uiString("Confirm")}</button>
            </div>
          ))}
          {(error || changed) && <div role="alert">{uiString("Order not carried out. Check the war and your authority.")}</div>}
          <div style={row}>
            <button type="button" className="oh-tap" disabled={busy} style={button} onClick={onCancel}>{uiString("Cancel")}</button>
            {onSend && <button type="button" className="oh-tap" disabled={disabled} style={button} onClick={onSend}>{uiString("Send as message")}</button>}
          </div>
        </div>
      )}
      {running && <div role="status">{uiString(TURN_RUNNING_NOTE)}</div>}
    </div>
  );
};
