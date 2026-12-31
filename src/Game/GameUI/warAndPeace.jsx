/*! Open Historia — war and peace on screen: an offer of peace, a call to arms, terms of one's own © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "A peace offer the player accepts or declines, with war weariness." "Also
// have war weariness, wars that end with terms and reparations." "Alliances
// that pull members into wars, with broken treaties costing reputation."
// "make it so peace is offered through the diplomatic chats instead of as a
// popup" (the owner, 2026-10-30).
//
// What the game itself decides of these is in AI/warAndPeace.js. This is what
// a player sees and answers:
//
//   CallToArmsCard     in a diplomatic chat, under the message in which an ally
//                      that was attacked asks the player for help: Honour the
//                      alliance / Break the treaty, and nothing said of what
//                      either does ("it should not explain what happens if you
//                      choose each option as that breaks immersion", the owner,
//                      2026-11-06). It was a card over the map.
//   PeaceOfferCard     in a diplomatic chat (chat.jsx), on the message that
//                      made it: an offer of peace and its terms. The player's
//                      to accept or decline when it was made to them; their
//                      own terms, waiting for the other side's leader, when
//                      they put them.
//   PeaceTermsForm     in the chat with an enemy: the player's own terms,
//                      which the chat sends as a message for that enemy's
//                      leader to answer, or, for an enemy another player plays,
//                      for that player to take or decline.
//   PeaceControls      under each of the player's wars in the Stats pane's
//                      Diplomacy tab: how weary each side is, and Propose
//                      peace, which opens the chat with the enemy.
//   ReparationsNote    in the same tab: who is paying whom, and for how long.
//
// An answer is the player's own country's and nobody else's. On a page that
// is playing a shared game it goes to the host as a request.

import React, { useLayoutEffect, useRef, useState } from "react";
import { TERRITORY_AS_HELD, TERRITORY_RESTORED, REPARATIONS_YEARS_CAP, normalizeReparations, previousSettlement, reparationShare } from "../../runtime/peaceTerms.js";
import { getStoredLanguage } from "../../runtime/i18n.js";
import { lookupLabel, uiString, translateNow } from "../../runtime/translator.js";
import { regionNames } from "../../runtime/regionLabels.js";
import { useRegionLanguage } from "../../runtime/useRegionLanguage.js";
import { canPauseWar, validCeasefire } from "../../runtime/ceasefire.js";
import { OccupiedGround, PeaceChoice, CeasefireNotice, ReparationPreview, ProposedBorders, useProposedBorders } from "./PeaceTable.jsx";
import { WarLosses } from "./ServicePanel.jsx";
import { localConditions } from "./peaceLanguage.js";
import { draftProblem, peaceDraft, peaceWording, termsFromForm } from "./peaceDraft.js";
import { PeaceRegions, useRegionFields } from "./PeaceRegions.jsx";
import { regionText } from "./peaceRegions.js";
import { conferenceTerms, previewClaims } from "./conferenceTerms.js";
import { ConferenceAssets, TreatyMap } from "./ConferenceChart.jsx";
import { countryLabel } from "./countryLabel.js";
export { termsFromForm };
import { wearinessOf, wearinessWord } from "../../runtime/warWeariness.js";
import { inSharedGame, requestFromHost } from "../../multiplayer/client/sharedGameBridge.js";
import { answerDiplomacy } from "../AI/gameplayLazy.js";
import { TURN_RUNNING_NOTE, isSimulationBusy } from "../AI/simulationStatus.js";

const NONE = Object.freeze([]);
const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const fold = (value) => clean(value).toLowerCase();

// Why nothing was done, in the player's words.
const refusalText = (error) => {
  if (/^Failed to commit canonical turn\b/i.test(error)) return uiString("Could not confirm the save. Check the terms before trying again.");
  if (error === "settlement-unavailable") return uiString("No settlement was applied. Check control of the regions and both national accounts.");
  if (error === "unchanged") return "Change at least one term to send a counteroffer.";
  if (error === "ceasefire") return uiString("Choose a ceasefire of 1 to 365 days.");
  if (error === "payment") return "Choose 0.25–10% for 1–20 years.";
  if (error === "conditions") return "Check the region names and conditions for duplicates or excessive length.";
  if (error === "no-territory") return uiString("A country would lose its last region. Return land or choose annexation.");
  if (error === "unknown-region") return uiString("Check the region name and who would own it under these borders.");
  if (error === "invalid-terms") return "That could not be done.";
  if (error === "not-open") return "This is no longer open.";
  if (error === "not-yours") return "This is not yours to answer.";
  if (error === "played") return "That side is led by another player: make peace with them in a chat.";
  if (error === "crossed") return "Another player fights on against you in this war, so no peace can take you out of it yet.";
  if (error === "no-war") return "That war is over.";
  if (error === "not-in-war") return "You are not in that war.";
  return clean(error) || "That could not be done.";
};

// Sends one answer: to the host of a shared game, else to the game itself.
//   where   for "propose": { chatId, messageId, to }, the thread and the message that put the terms, and the
//           country they are put to (another player is put them by name)
// Resolves { ok, error, accepted, to, offerId }.
export const sendPeaceAnswer = async (op, ref, terms = null, where = {}) => {
  if (isSimulationBusy()) return { ok: false, error: TURN_RUNNING_NOTE, accepted: false, to: "" };
  try {
    if (inSharedGame()) {
      const answer = await requestFromHost("peace", { op, ref, terms: terms ?? {}, ...(clean(where.to) ? { to: clean(where.to) } : {}) });
      return { ok: answer.ok === true, error: answer.ok ? "" : clean(answer.error), accepted: answer.ok === true && (op === "accept" || op === "honour" || op === "direct"), to: "" };
    }
    return await answerDiplomacy({ op, ref, terms, campaignId: where.campaignId, to: clean(where.to), chatId: clean(where.chatId), messageId: clean(where.messageId) });
  } catch (error) {
    return { ok: false, error: clean(error?.message) || "That could not be done.", accepted: false, to: "" };
  }
};
const send = sendPeaceAnswer;
export { refusalText as peaceRefusalText };

// Terms in the player's words: the ground, the land and the country handed
// over, the money, and any other conditions.
export const TermsText = ({ terms }) => {
  const original = Array.isArray(terms?.conditions) ? terms.conditions.join("; ") : "";
  const translated = original && original !== localConditions(original, uiString);
  return (
    <div data-no-translate style={{ overflowWrap: "anywhere" }}>
      {peaceWording(terms, uiString).map((text, index) => (
        <div key={index} dir="auto">{text.charAt(0).toUpperCase() + text.slice(1)}{/[.!?。！？]$/.test(text) ? "" : "."}</div>
      ))}
      {translated && <details style={{ marginTop: ".4rem", fontSize: ".76rem", opacity: .8 }}>
        <summary style={{ cursor: "pointer" }}>{uiString("Original")}</summary>
        <div dir="auto">{original}</div>
      </details>}
    </div>
  );
};

const buttonStyle = (primary) => ({
  backgroundColor: primary ? "#2bc1f3" : "rgba(255,255,255,0.06)",
  border: `1px solid ${primary ? "#2bc1f3" : "rgba(255,255,255,0.18)"}`,
  borderRadius: "8px",
  color: primary ? "#04141a" : "#e7e9ea",
  cursor: "pointer",
  flex: 1,
  fontSize: "0.72rem",
  fontWeight: 800,
  minHeight: "2.3rem",
  padding: "0.35rem 0.6rem",
});

// ---- in a diplomatic chat -----------------------------------------------------------------

const CALL_STATUS_TEXT = Object.freeze({
  honoured: "You answered the call",
  refused: "You refused",
  lapsed: "No longer open",
});

// A call to arms, under the message in which the ally that was attacked asked
// for help (runtime/alliances.js world.callsToArms). Asked of the player and
// still open: its two answers. Answered: what the answer was.
//   call      a world.callsToArms entry
//   viewer    the player's country
export const CallToArmsCard = ({ call, viewer }) => {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (fold(call?.ally) !== fold(viewer)) return null;
  const open = call?.status === "open";
  const act = async (op) => {
    if (busy) return;
    setBusy(true);
    setError("");
    const answer = await send(op, call.id);
    setBusy(false);
    if (!answer.ok) setError(refusalText(answer.error));
  };
  return (
    <div data-oh-part="diplomacy.allianceCall" role="group" data-call-to-arms={call?.id} style={{ display: "flex", flexDirection: "column", gap: "0.4rem", margin: "0.35rem 0" }}>
      {error ? <div role="alert" style={{ color: "#fca5a5", fontSize: "0.74rem" }}>{error}</div> : null}
      {open ? (
        <div style={{ display: "flex", gap: "0.5rem" }}>
          <button data-oh-part="diplomacy.allianceHonour" type="button" className="oh-tap" disabled={busy} onClick={() => act("honour")} style={buttonStyle(true)}>Honour the alliance</button>
          <button data-oh-part="diplomacy.allianceRefuse" type="button" className="oh-tap" disabled={busy} onClick={() => act("refuse")} style={buttonStyle(false)}>Break the treaty</button>
        </div>
      ) : (
        <span style={{ color: "rgba(255,255,255,0.5)", fontSize: "0.68rem", fontWeight: 700 }}>{CALL_STATUS_TEXT[call?.status] ?? ""}</span>
      )}
    </div>
  );
};

// (Accepted: peace is made between the two. A country another player fights on beside may stay in the war:
// AI/warAndPeace.js leavingByPeace.)
const OFFER_STATUS_TEXT = Object.freeze({
  accepted: "Accepted: peace is made",
  withdrawn: "Withdrawn",
  declined: "Declined",
  lapsed: "No longer on the table",
});

function BorderProblem({ plan }) {
  const language = useRegionLanguage();
  const region = plan.retained;
  if (!region) return <div className="oh-peace-warning" role="alert" data-no-translate="">{refusalText(plan.error)}</div>;
  const { label } = regionNames(region.id, region.name, { language, translate: lookupLabel });
  return <div className="oh-peace-warning" role="alert" data-no-translate="">
    <strong dir="ltr"><bdi>{label}</bdi> → <bdi>{countryLabel(region.to)}</bdi></strong>
    <div>{uiString("These borders already give the region to this country. Remove the transfer or change the borders.")}</div>
  </div>;
}

// An offer of peace, in the chat it was made in, under the message that made
// it. Made to the player and still open: Accept / Decline. The player's own
// terms: waiting for an answer, or what became of them.
//   offer     a world.peaceOffers entry
//   viewer    the player's country
export const PeaceOfferCard = ({ offer, viewer, world, onCounter, editing = false, waiting = false, replied = false, requestDecision = null }) => {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const mine = fold(offer?.from) === fold(viewer);
  const toMe = fold(offer?.to) === fold(viewer);
  const open = offer?.status === "open";
  const act = async (op) => {
    if (busy) return;
    setBusy(true);
    setError("");
    const answer = await send(op, offer.id);
    setBusy(false);
    if (!answer.ok) setError(refusalText(answer.error));
  };
  const pause = validCeasefire(offer?.terms);
  const war = open && world?.wars?.find(w => w.id === offer.warId);
  const borders = useProposedBorders(world, war, offer?.from, offer?.to, offer?.terms, inSharedGame());
  const noPayment = Boolean(offer?.terms?.annexed && offer?.terms?.reparations);
  const incompatible = noPayment || Boolean(borders?.error);
  const state = open ? (mine ? (replied ? uiString("No formal answer yet") : "Waiting for their answer") : "")
    : pause && offer?.status === "accepted" ? uiString("Ceasefire agreed")
    : offer?.counteredBy ? (toMe ? uiString("You made a counteroffer") : uiString("They made a counteroffer"))
    : offer?.status === "declined" && toMe ? uiString("You declined their offer")
    : offer?.status === "declined" && mine ? uiString("They declined your offer")
    : OFFER_STATUS_TEXT[offer?.status] ?? "";
  const disabled = busy || waiting || editing;
  return (
    <div data-oh-part="diplomacy.peaceOffer" role="group" data-peace-offer={offer?.id} style={{ background: "rgba(255,255,255,0.04)", border: `1px solid ${open && toMe ? "rgba(43,193,243,0.55)" : "rgba(255,255,255,0.14)"}`, borderRadius: "12px", color: "#e7e9ea", display: "flex", flexDirection: "column", gap: "0.4rem", fontSize: "0.78rem", lineHeight: 1.4, margin: "0.35rem 0", opacity: open ? 1 : 0.72, padding: "0.7rem 0.85rem" }}>
      <span style={{ color: "rgba(255,255,255,0.55)", fontSize: "0.64rem", fontWeight: 800, letterSpacing: "0.06em", textTransform: "uppercase" }}>
        {pause ? <>{uiString("Ceasefire")} · <span>{mine ? offer?.to : offer?.from}</span></>
          : mine ? <>Your terms of peace · <span>{offer?.to}</span></> : <>Peace offered · <span>{offer?.from}</span></>}
        {state ? <> · {state}</> : null}
      </span>
      <div style={{ color: "rgba(255,255,255,0.85)" }}><TermsText terms={offer?.terms} /></div>
      <ProposedBorders plan={borders} />
      {borders?.error && <BorderProblem plan={borders} />}
      {open && noPayment && <span data-no-translate="">{uiString("Annexation rules out reparations between these countries.")}</span>}
      {open && !incompatible && offer?.terms?.reparations && <ReparationPreview world={world} payment={offer.terms.reparations} />}
      {error ? <div role="alert" style={{ color: "#fca5a5" }}>{error}</div> : null}
      {open && mine && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: ".4rem" }}>
          {replied && requestDecision && !incompatible && <button data-peace-request="true" type="button" className="oh-tap"
            disabled={disabled} onClick={requestDecision} style={{ ...buttonStyle(true), flex: "1 1 7rem" }}>
            {uiString("Ask for a decision")}
          </button>}
          <button data-peace-withdraw="true" type="button" className="oh-tap" disabled={busy}
            onClick={() => act("withdraw")} style={{ ...buttonStyle(false), flex: "0 1 auto" }}>
            {uiString("Withdraw offer")}
          </button>
        </div>
      )}
      {open && toMe ? (
        <div style={{ display: "flex", flexWrap: "wrap", gap: "0.45rem" }}>
          <button data-oh-part="diplomacy.peaceAccept" type="button" className="oh-tap" disabled={disabled || incompatible} onClick={() => act("accept")}
            style={disabled || incompatible ? { ...buttonStyle(false), opacity: .48, cursor: "not-allowed" } : buttonStyle(true)}>Accept</button>
          {onCounter && (
            <button data-oh-part="diplomacy.peaceCounter" type="button" className="oh-tap" aria-expanded={editing} disabled={disabled} onClick={() => onCounter(offer)}
              style={{ ...buttonStyle(false), flex: "1.25 1 auto", color: "#2bc1f3", borderColor: "rgba(43,193,243,.46)", background: "rgba(43,193,243,.08)" }}>Counteroffer</button>
          )}
          <button data-oh-part="diplomacy.peaceDecline" type="button" className="oh-tap" disabled={disabled} onClick={() => act("decline")} style={buttonStyle(false)}>Decline</button>
        </div>
      ) : null}
    </div>
  );
};

const fieldStyle = { boxSizing: "border-box", minWidth: 0, backgroundColor: "rgba(0,0,0,0.35)", border: "1px solid rgba(255,255,255,0.16)", borderRadius: "6px", color: "#e7e9ea", fontSize: "0.66rem", padding: "0.3rem 0.4rem", width: "100%" };

// What becomes of the enemy country: "free" (nothing), "annex" (all its land is
// the player's), or a kind of puppet of the player's (runtime/puppets.js).
const COUNTRY_CHOICES = Object.freeze([
  { key: "free", label: "Their country stays independent" },
  { key: "annex", label: "We annex all of their country" },
  { key: "satellite", label: "Their country becomes our puppet state" },
  { key: "protectorate", label: "Their country becomes our protectorate" },
  { key: "client", label: "Their country becomes our client state" },
]);
// A draft is local to one offer. No answer is recorded until Send succeeds.
export const PeaceTermsForm = ({ viewer, enemy, world, war, date, players = NONE, person = false, busy = false, replyTo = null, settlement = false, victory = null, shapes, onSend, onCancel }) => {
  const original = replyTo?.terms;
  const [draft, setDraft] = useState(() => peaceDraft(viewer, enemy, original));
  const [review, setReview] = useState(false);
  const form = useRef(null);
  useLayoutEffect(() => {
    if (!settlement) return;
    const body = form.current?.closest("[data-oh-report-body]");
    if (body) body.scrollTop = 0;
  }, [settlement, review]);
  const [said, setSaid] = useState("");
  const [sending, setSending] = useState(false);
  const shared = players.length > 1 || person;
  const regions = useRegionFields(world, war, viewer, enemy, draft, original, shared, victory);
  const proposed = termsFromForm({ ...draft, viewer, enemy, original,
    ours: regions?.ours.refs ?? regionText(draft.ours), theirs: regions?.theirs.refs ?? regionText(draft.theirs) });
  const terms = conferenceTerms(victory, regions?.choices, proposed);
  const selected = previewClaims(victory, regions?.choices, terms);
  const leadingAlly = Boolean(victory && viewer !== victory.winner);
  const choiceName = choice => {
    if (!leadingAlly || choice.key === "free") return choice.label;
    const label = { annex: "Annex", satellite: "Puppet state", protectorate: "Protectorate", client: "Client state" };
    return uiString(label[choice.key]) + " · " + countryLabel(viewer);
  };
  const allowed = choice => !victory || choice.key === "free" ||
    (choice.key === "annex" ? victory.annexable : victory.canSubordinate);
  const unverified = !regions && !draft.pause && !terms.annexed &&
    [draft.ours, draft.theirs].some(field => typeof field === "object" && regionText(field));
  const canPause = !settlement && canPauseWar(war, viewer, enemy, players);
  const borders = useProposedBorders(world, war, viewer, enemy, terms, shared);
  const problem = draft.pause && !canPause ? "not-open" : regions?.invalid || unverified ? "unknown-region"
    : draftProblem(draft, terms, original) || selected?.error || borders?.error;
  const patch = fields => { setSaid(""); setDraft({ ...draft, ...fields }); };
  const blocked = busy || sending;
  const field = key => ({
    value: key === "ours" || key === "theirs" ? regionText(draft[key]) : draft[key], disabled: blocked,
    onChange: event => patch({ [key]: event.target.value }),
  });
  const put = async () => {
    if (blocked || problem) return;
    if (settlement && !review) {
      setReview(true);
      return;
    }
    setSending(true);
    setSaid("");
    try {
      const error = await onSend(terms, replyTo);
      if (error) setSaid(refusalText(error));
    } catch (error) {
      setSaid(refusalText(error?.message));
    } finally {
      setSending(false);
    }
  };
  const noteStyle = { fontSize: ".59rem", lineHeight: 1.4, color: "var(--oh-grey-text)" };
  return (
    <div ref={form} data-oh-part="diplomacy.peaceForm" data-peace-terms-form="true" style={{ maxHeight: "min(50dvh, 30rem)", overflowY: "auto", flexShrink: 0, marginBottom: ".5rem", padding: ".55rem .62rem", border: "1px solid rgba(255,255,255,.1)", borderRadius: 10, background: "rgba(255,255,255,.03)", display: "flex", flexDirection: "column", gap: ".38rem" }}>
      {settlement && review ? <div data-oh-part="warReport.review" style={{ fontSize: ".8rem", lineHeight: 1.55 }}>
        <TermsText terms={terms} />
        <ProposedBorders plan={borders} />
        {selected && <ConferenceAssets world={world} review={victory} claims={selected.claims} />}
        {terms.reparations && <ReparationPreview world={world} payment={terms.reparations} />}
      </div> : <>
      {original && <div style={{ padding: ".32rem .5rem", borderLeft: "2px solid #2bc1f3", color: "#d7dce0", fontSize: ".65rem", lineHeight: 1.4 }}>
        <strong style={noteStyle}>Their terms</strong>
        <TermsText terms={original} />
      </div>}
      {!settlement && (original || !canPause) && <strong style={{ fontSize: ".68rem", color: "#e7e9ea" }}>{original ? "Your counteroffer" : "Propose peace"}</strong>}
      {canPause && <PeaceChoice draft={draft} patch={patch} date={date} disabled={blocked} />}
      {!settlement && <OccupiedGround world={world} war={war} viewer={viewer} enemy={enemy} />}
      {!draft.pause && <>
      {!settlement && <>
      {!original && <div style={noteStyle}>{person ? "Your terms are sent in this chat, where they accept or decline them." : "Your terms are sent in this chat. Their leader answers them in the reply: accepts, declines or offers other terms."}</div>}
      <select data-oh-part="diplomacy.peaceField" aria-label="The ground" {...field("ground")} style={fieldStyle}>
        <option value={TERRITORY_RESTORED}>The old borders: every region goes back</option>
        <option value={TERRITORY_AS_HELD}>Each side keeps the ground it holds</option>
      </select>
      </>}
      {!selected && <ProposedBorders plan={borders} />}
      {draft.ground === TERRITORY_RESTORED && previousSettlement(world, war, viewer, enemy) &&
        <div data-no-translate="" style={{ ...noteStyle, color: "#e6c6a4" }}>{uiString("Only the borders at the start of this war will be restored. Earlier peace treaties still apply.")}</div>}
      {!settlement && <WarLosses world={world} war={war} viewer={viewer} />}
      <select data-oh-part="diplomacy.peaceField" aria-label="Their country" {...field("country")} style={fieldStyle}>
        {original && peaceDraft(viewer, enemy, original).country === "keep" && <option value="keep">Keep their demand</option>}
        {COUNTRY_CHOICES.filter(allowed).map(choice => <option key={choice.key} value={choice.key}
          data-no-translate={leadingAlly && choice.key !== "free" ? "" : undefined}>{choiceName(choice)}</option>)}
      </select>
      {selected && <ConferenceAssets world={world} review={victory} claims={selected.claims}
        regions={regions} shapes={shapes} update={theirs => patch({ theirs })} blocked={blocked} editing />}
      {selected && <ProposedBorders plan={borders} />}
      {!terms.annexed && (regions ? <>
        {!settlement && <TreatyMap {...{ world, viewer, enemy, regions, patch, blocked }} />}
        <PeaceRegions label={uiString(victory && war.outcome?.chair ? "Regions to transfer" : "Regions they cede to us")} selection={regions.theirs}
          blocked={blocked} update={theirs => patch({ theirs })} style={fieldStyle} />
        {!settlement && <PeaceRegions label={uiString("Regions we cede to them")} selection={regions.ours}
          blocked={blocked} update={ours => patch({ ours })} style={fieldStyle} />}
      </> : <>
        <input data-oh-part="diplomacy.peaceField" aria-label="Regions they cede to us" placeholder="Regions they cede to us, by name, comma between" {...field("theirs")} style={fieldStyle} />
        {!settlement && <input data-oh-part="diplomacy.peaceField" aria-label="Regions we cede to them" placeholder="Regions we cede to them, by name, comma between" {...field("ours")} style={fieldStyle} />}
      </>)}
      {!terms.annexed && <div style={{ display: "flex", flexWrap: "wrap", alignItems: "end", gap: ".4rem" }}>
        <label style={{ ...noteStyle, flex: "1.4 1 6rem", minWidth: 0 }}>
          Reparations
          <select data-oh-part="diplomacy.peaceField" aria-label="Reparations" {...field("money")} style={fieldStyle}>
            <option value="none">Nobody pays</option>
            <option value="they">They pay</option>
            {!leadingAlly && <option value="we">We pay</option>}
          </select>
        </label>
        {draft.money !== "none" && <>
          <label style={{ ...noteStyle, flex: "1 1 4rem", minWidth: 0 }}>Share of GDP · %
            <input data-oh-part="diplomacy.peaceField" inputMode="decimal" {...field("percent")} style={fieldStyle} />
          </label>
          <label style={{ ...noteStyle, flex: ".7 1 3rem", minWidth: 0 }}>Years
            <input data-oh-part="diplomacy.peaceField" type="number" min={1} max={REPARATIONS_YEARS_CAP} {...field("years")} style={fieldStyle} />
          </label>
        </>}
      </div>}
      {terms.annexed && <span data-no-translate="" style={noteStyle}>{uiString("Annexation rules out reparations between these countries.")}</span>}
      {terms.reparations && problem !== "payment" && <ReparationPreview world={world} payment={terms.reparations} />}
      {!settlement && <textarea data-oh-part="diplomacy.peaceField" aria-label="Other conditions" placeholder="Any other conditions, a line each" rows={2} {...field("more")} style={{ ...fieldStyle, resize: "vertical", minHeight: "2.3rem" }} />}
      </>}
      </>}
      {(said || problem) && <div role="status" style={{ ...noteStyle, ...(problem === "unchanged" ? {} : { color: "#fca5a5" }) }}>{said || refusalText(problem)}</div>}
      <div style={{ display: "flex", justifyContent: "flex-end", gap: ".35rem" }}>
        <button data-oh-part="diplomacy.peaceCancel" type="button" className="oh-tap-row" disabled={sending} onClick={() => { if (review) { setReview(false); setSaid(""); } else onCancel?.(); }} style={{ border: "1px solid rgba(255,255,255,.1)", borderRadius: 8, background: "transparent", color: "rgba(255,255,255,.7)", padding: ".36rem .52rem", fontSize: ".65rem", cursor: "pointer" }}>{review ? uiString("Edit") : uiString("Cancel")}</button>
        <button data-oh-part="diplomacy.peaceSend" type="button" className="oh-tap-row" disabled={blocked || Boolean(problem)} onClick={put} style={{ border: "1px solid #2bc1f3", borderRadius: 8, background: "#2bc1f3", color: "#04141a", padding: ".36rem .52rem", fontSize: ".65rem", fontWeight: 800, opacity: problem ? .5 : 1, cursor: blocked ? "wait" : problem ? "default" : "pointer" }}>{settlement ? uiString(review ? "Confirm settlement" : "Review terms") : original ? "Send counteroffer" : "Send terms"}</button>
      </div>
    </div>
  );
};

// ---- in the Stats pane --------------------------------------------------------------------

const smallButton = { background: "none", border: "none", color: "#2bc1f3", cursor: "pointer", display: "block", font: "inherit", fontSize: "0.61rem", fontWeight: 700, marginTop: "0.22rem", padding: 0, textAlign: "left" };

// Under one of a country's wars: how weary each side's first country is, and,
// where the war is the player's own and is being fought, Propose peace, which
// opens the chat with the enemy, where the terms are put (PeaceTermsForm).
//   war      the war as the pane lists it ({ id, status, sideA, sideB })
//   world    the world
//   viewer   the player's country
const WearyWord = ({ value }) => {
  const word = wearinessWord(value);
  return word === "exhausted" ? <>exhausted</>
    : word === "war-weary" ? <>war-weary</>
      : word === "strained" ? <>strained</>
        : word === "uneasy" ? <>uneasy</>
          : null;
};

export const PeaceControls = ({ war, world, viewer, date }) => {
  const sides = [Array.isArray(war?.sideA) ? war.sideA : NONE, Array.isArray(war?.sideB) ? war.sideB : NONE];
  const mine = sides.findIndex((members) => members.some((member) => fold(member) === fold(viewer)));
  const leads = [clean(sides[0][0]), clean(sides[1][0])].filter(Boolean);
  const theirs = mine >= 0 ? clean(sides[1 - mine][0]) : "";
  const own = mine >= 0 ? clean(sides[mine].find((member) => fold(member) === fold(viewer))) : "";
  const weary = (mine >= 0 ? [own, theirs].filter(Boolean) : leads)
    .map((name) => ({ name, value: Math.round(wearinessOf(world?.warWeariness, name)) }))
    .filter((entry) => entry.value > 0);
  const fought = ["active", "ceasefire"].includes(fold(war?.status || "active"));
  // (Loaded when asked: the chat panel imports this file.)
  const openChat = () => import("./chat.jsx").then((module) => module.requestDiplomaticChat(theirs)).catch(() => {});
  return (
    <div style={{ marginTop: "0.25rem" }}>
      <CeasefireNotice war={war} date={date} />
      {fought && <WarLosses world={world} war={war} viewer={viewer} />}
      {weary.length > 0 ? (
        <div style={{ color: "rgba(255,255,255,0.58)", fontSize: "0.61rem" }}>
          <span>War weariness: </span>
          {weary.map((entry, at) => (
            <React.Fragment key={entry.name}>
              {at > 0 ? " · " : null}
              <span data-no-translate>{`${translateNow(entry.name)} ${entry.value}`}</span>
              {wearinessWord(entry.value) ? <> (<WearyWord value={entry.value} />)</> : null}
            </React.Fragment>
          ))}
        </div>
      ) : null}
      {mine >= 0 && fought && theirs ? (
        <button data-oh-part="diplomacy.peaceOpenChat" type="button" className="oh-tap-row" onClick={openChat} style={smallButton}>Propose peace in the chat</button>
      ) : null}
    </div>
  );
};

// Who is paying a country reparations, and whom it pays.
export const ReparationsNote = ({ world, target }) => {
  const key = fold(target);
  const rows = normalizeReparations(world?.reparations).filter((entry) => fold(entry.payer) === key || fold(entry.receiver) === key);
  if (rows.length === 0) return null;
  return (
    <div style={{ color: "rgba(255,255,255,0.7)", fontSize: "0.66rem", lineHeight: 1.45, marginTop: "0.55rem" }}>
      <div style={{ fontWeight: 800 }}>Reparations</div>
      {rows.map((entry) => {
        const parties = { payer: translateNow(entry.payer), receiver: translateNow(entry.receiver) };
        return <div key={entry.id} data-no-translate="">
          {entry.cashOutstanding
            ? uiString("{{payer}} still owes {{receiver}} reparations.", parties)
            : uiString("{{payer}} pays {{receiver}} {{rate}}% of GDP each year.", {
              ...parties, rate: (reparationShare(entry) * 100).toLocaleString(getStoredLanguage(),
                entry.assessment ? { maximumSignificantDigits: 4 } : { maximumFractionDigits: 2 }),
            })}
          {entry.assessment && !entry.cashOutstanding && <div style={{ opacity: .8 }}>
            {uiString("Original rate on the pre-union share of GDP · {{rate}}%", {
              rate: (entry.share * 100).toLocaleString(getStoredLanguage(), { maximumFractionDigits: 2 }),
            })}
          </div>}
          <ReparationPreview world={world} payment={entry} />
        </div>;
      })}
    </div>
  );
};

