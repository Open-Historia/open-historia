/*! Open Historia — national policy in the War Room. AGPL-3.0-or-later. */
import React, { useEffect, useMemo, useRef, useState } from "react";
import { mutateCanonicalTurnState } from "../../runtime/gameState.js";
import { getLibraryState } from "../../runtime/library.js";
import { isSharedGame } from "../../runtime/humanPolities.js";
import { getActiveEconomicDisplayCurrency } from "../../runtime/economicDisplayCurrency.js";
import { cashLabel } from "./countryAccounts.js";
import { assignedFlight, flightStatus } from "../../runtime/nuclearFlight.js";
import { arsenalBills, arsenalLabels, arsenalTypes, availableReserve, inventory } from "../../runtime/nuclearArsenal.js";
import { bands } from "./theaterData.js";
import { crisisDays, deterrentOf, nuclearDecision, nuclearOpponents, reliefIncident, RESERVE_MARKS,
  restraintAgreements, restraintBetween, restraintDays, restraintPartners } from "../../runtime/nuclearPolicy.js";
import { deterrenceCost, emergencyMeasures, nuclearReview, policyLabels, restraintStanding, restraintTerms } from "../../runtime/nuclearReview.js";
import { rebuilding } from "../../runtime/modernDayTrade.js";
import { getStoredLanguage } from "../../runtime/i18n.js";
import { translateNow, uiString as t } from "../../runtime/translator.js";
import { isSharedMultiplayerSession } from "../../multiplayer/client/sharedGameBridge.js";
import { isSceneInProgress } from "../AI/interactiveRewind.js";
import { isSimulationBusy } from "../AI/simulationStatus.js";
import { campaignClock, useCampaignClock } from "./campaignClock.js";
import { useTurnRunning } from "./useTurnRunning.js";
import { unseenEventIdsFor, useUnseenEventIds } from "./useUnseenEvents.js";
import "./nuclearPolicy.css";

const actions = {
  standDown: "Take off duty", restore: "Return to duty", dispatch: "Send wing", recall: "Recall",
  withdraw: "Withdraw pledge", pledge: "Pledge no first use", disarm: "Disarm permanently",
  reduce: "Reduce the reserve by one", use: "Use nuclear weapons", accord: policyLabels.accord, relief: policyLabels.relief };
const measures = { reserve: "Reserve", reputation: "International reputation", stability: "Stability", weariness: "War weariness",
  resources: "Supplies", reconstruction: "Damaged industrial capacity" };
const number = n => n.toLocaleString(getStoredLanguage() || undefined);
const posture = member => !member.reserve ? member.renounced ? policyLabels.disarm : "Reserve exhausted"
  : member.pledged ? policyLabels.pledge : policyLabels.withdraw;
const countryLabel = (world, country) => {
  const name = world.polityOverrides?.[country]?.name || country;
  return translateNow(name) || name;
};

const reserveOf = member => <bdi dir="ltr">{number(member.reserve)} / {number(member.capacity ?? RESERVE_MARKS)}</bdi>;
const cash = value => {
  const label = cashLabel(value, getActiveEconomicDisplayCurrency());
  return <bdi dir="ltr" title={label.exact}>{label.text}</bdi>;
};

export function PublicDeterrence({ world, country }) {
  const member = deterrentOf(world, country);
  if (!member) return null;
  return <div data-no-translate="" data-oh-part="diplomacy.deterrence" className="oh-doctrine-note">
    {t("Nuclear deterrence")} · {t(posture(member))} · {reserveOf(member)}
  </div>;
}

function Consequences({ preview, world }) {
  const place = preview.flight?.nameOfArea;
  return <div className="oh-doctrine-review" data-oh-part="command.consequences">
    <strong>{t(actions[preview.action])}{preview.target && <> · <bdi>{place ? translateNow(place) : countryLabel(world, preview.target)}</bdi></>}</strong>
    {preview.service && <div>{t(arsenalLabels[preview.service])}</div>}
    {preview.action === "standDown" && <div>{t("Off-duty reserves cost half as much and cannot respond.")}</div>}
    {preview.flight && <div className="oh-doctrine-effects">
      <bdi>{preview.flight.name || preview.flight.id}</bdi>
      {place && <div><bdi>{countryLabel(world, preview.target)}</bdi></div>}
      {preview.flight.balance != null && <div className="oh-service-line">
        <span>{t("Air control")}</span><bdi dir="ltr">{number(preview.flight.balance)}%</bdi>
      </div>}
      {preview.action === "dispatch" && <div>
        {t("This order returns the air force to your control.")} {t("A flight takes one day. You must confirm any use separately.")}
      </div>}
    </div>}
    {preview.exchange && <strong role="alert" className="oh-doctrine-warning">
      {t("The other government will retaliate. Both countries will be hit.")}
    </strong>}
    {preview.action === "use" && <div>{t("Civilians need urgent aid. The war continues until a settlement is reached.")}</div>}
    {preview.action === "withdraw" && <div>{t("Deterrence costs rise by 50% until the pledge is restored.")}</div>}
    {preview.action === "disarm" && <div>{t("This removes your entire reserve and its upkeep for the rest of the campaign.")}</div>}
    {preview.upkeep && <div className="oh-service-line">
      <span>{t("Cost per month")}</span><bdi dir="ltr">{cash(preview.upkeep[0])} → {cash(preview.upkeep[1])}</bdi>
    </div>}
    {preview.action === "accord" && <>
      <div>{t(restraintTerms)}</div>
      <div className="oh-doctrine-effects">
        <bdi>{t("International reputation")}</bdi>
        <div className="oh-service-line"><span>{t("When it ends")}</span><bdi dir="ltr">+{number(restraintStanding.honored)}</bdi></div>
        <div className="oh-service-line"><span>{t("If broken")}</span><bdi dir="ltr">{number(restraintStanding.broken)}</bdi></div>
      </div>
    </>}
    {preview.relief && <>
      <div className="oh-service-line"><span>{t("Treasury")}</span>{cash(preview.relief.available)}</div>
      <div className="oh-service-line"><span>{t("Emergency civilian aid")} · {number(.05)}% {t("GDP")}</span>
        {cash(-BigInt(preview.relief.cost))}</div>
      {!preview.relief.affordable && <div className="oh-doctrine-warning" role="alert">{t("Insufficient funds")}</div>}
    </>}
    {preview.effects.filter(row => Object.keys(row).length > 1).map(row => <div key={row.country} className="oh-doctrine-effects">
      <bdi>{countryLabel(world, row.country)}</bdi>
      {Object.entries(measures).map(([field, label]) => {
        if (!row[field]) return null;
        const [before, after] = row[field];
        return <div key={field} className="oh-service-line">
          <span>{t(label)}</span>
          <bdi dir="ltr">{number(before)} → {number(after)}{field === "reconstruction" ? "%" : ""}</bdi>
        </div>;
      })}
    </div>)}
    {preview.relations.length > 0 && <div className="oh-doctrine-effects">
      <bdi>{t("Relations")}</bdi>
      {preview.relations.map(({ other, current, next }, i) => <React.Fragment key={other}>
        {i === 1 && <div className="oh-doctrine-warning">{t(emergencyMeasures)}</div>}
        <div className="oh-service-line">
          <bdi>{countryLabel(world, other)}</bdi><bdi dir="ltr">{number(current)} → {number(next)}</bdi>
        </div>
      </React.Fragment>)}
    </div>}
    {preview.effects.some(row => row.reconstruction) &&
      <div>{t("Rebuild damaged capacity through Production. Reserves can cover shortages.")}</div>}
  </div>;
}

const scenario = () => getLibraryState()?.activeGame?.scenarioId || getLibraryState()?.runtimeScenario?.id;
const reset = "The situation has changed. Review the decision again.";
function Inventory({ member, selected, select, upkeep }) {
  const { slots, stock, inactive } = inventory(member);
  const bills = upkeep == null ? null : arsenalBills(member, upkeep);
  return <div className="oh-arsenal-list" role="group" aria-label={t("Nuclear arsenal")}>
    {arsenalTypes.map(type => <button key={type} type="button" className="oh-tap" data-oh-reserve={type}
      disabled={!stock[type]} aria-pressed={selected === type} onClick={() => select(type)}>
      <span>{t(arsenalLabels[type])}{inactive.includes(type) && <small>{t("Off duty")}</small>}</span>
      <bdi dir="ltr">{number(stock[type])} / {number(slots[type])}</bdi>
      {bills && <span>{cash(bills[type])}</span>}
    </button>)}
  </div>;
}

const flightMessages = {
  pending: "Advance one day for the flight report. Nothing will be used automatically.",
  ready: "Flight complete. Review the decision today or recall the order.",
  expired: "The flight report has expired.",
  failed: "The wing did not fly. No reserve was spent.",
};
const wingName = wing => wing?.name || wing?.id;
function FlightPlan({ world, actor, today, opponents, member, remaining, aircraft, air, assigned, status, button,
  selection, setSelection, onFocus, onSelect, picking, running, disabled }) {
  const order = assigned?.mission;
  const regionId = order?.clearance.region || selection.region;
  const region = air?.region(regionId);
  const target = order?.against || selection.target;
  const warId = order?.clearance.warId || selection.warId;
  const opponent = opponents.find(row => row.war.id === warId && row.country === target);
  const zone = region && air?.zones.find(row => row.key === region.area && !row.water);
  const band = zone && bands[zone.band];
  const held = region?.held && region.country === target && opponent;
  const available = !zone || !held || !air ? [] : air.wings.filter(wing =>
    (wing.mission?.state !== "standing" || wing.mission.kind === "grounded") && air.canFly(wing, region.at));
  const wing = assigned ?? available.find(row => row.id === selection.wing) ?? available[0];
  const pact = target && restraintBetween(world, actor, target);
  const otherCrisis = target && crisisDays(world, target, today);
  const used = opponent && world.nuclearPolicy.incidents.some(row => row.warId === opponent.war.id);
  const choose = () => {
    if (picking) return onSelect(null);
    if (!air || disabled) return;
    if (running) campaignClock.pauseForDiplomacy();
    onSelect(id => {
      const area = air.region(id);
      const war = area && opponents.find(row => row.country === area.country)?.war;
      setSelection({ region: id, target: area?.country, warId: war?.id, invalid: !area });
    });
  };
  const detail = !aircraft ? "Air force unavailable."
    : !air ? "Loading…"
    : selection.invalid && !assigned ? "There is no land there."
    : !opponents.length ? "Only available during an active war."
    : !regionId ? ""
    : !region || !held ? "Choose a region held by a wartime opponent."
    : !availableReserve(member, "air") ? "No active air-based reserve."
    : pact ? restraintTerms
    : used ? "This war has already seen nuclear use."
    : remaining || otherCrisis ? "Nuclear crisis"
    : !zone ? "Not available"
    : zone.band !== "strong" ? "Strong air control is required in this area."
    : !wing || !air.canFly(wing, region.at) ? "No available bomber or strike wing can fly this mission."
    : member.pledged ? "No first use pledged"
    : "";
  const title = region && (translateNow(region.name) || region.name || countryLabel(world, region.country));
  const send = !detail && !picking && held && wing && zone && (!assigned || status === "ready") &&
    button(assigned ? "use" : "dispatch", { ...opponent, wingId: wing.id, region: regionId, area: zone.key, label: title });
  return <div className="oh-flight-plan" data-oh-part="command.flight">
    {!assigned && aircraft && <button type="button" className="oh-tap oh-region-choice" data-oh-doctrine="region"
      disabled={!picking && (disabled || !air)} aria-pressed={picking} onClick={choose}>
      {picking ? t("Cancel") : t("Select region")}
    </button>}
    {picking && <div role="status">{t("Click a region on the map.")}</div>}
    {!picking && region && <button type="button" className="oh-tap oh-flight-area" data-oh-doctrine="focus"
      onClick={() => onFocus(region.outlines().flat())} title={t("Show on map")}>
      <span><bdi>{title}</bdi>
        <small><bdi>{countryLabel(world, region.holder || region.country)}</bdi> · {t("Show on map")}</small>
      </span>
      {band && <span style={{ color: band.text }}><bdi dir="ltr">{number(zone.balance)}%</bdi>
        <small>{t("Air control")} · {t(band.label)}</small></span>}
    </button>}
    {assigned && <>
      <div className="oh-service-line"><span>{t("Wing")}</span><bdi>{wingName(assigned)}</bdi></div>
      <div role="status">{t(flightMessages[status])}</div>
    </>}
    {!picking && !assigned && wing && <label>{t("Wing")}
      <select className="oh-tap" data-oh-doctrine="wing" value={wing.id} disabled={disabled}
        onChange={event => setSelection({ ...selection, wing: event.target.value })}>
        {available.map(item => <option value={item.id} key={item.id}>{wingName(item)} · {t("Readiness")} {number(item.ready)}%</option>)}
      </select>
    </label>}
    {!picking && detail && <div className="oh-doctrine-warning" role="status">{t(detail)} {detail === restraintTerms
      ? t("{{value}} days", { value: number(restraintDays(pact)) })
      : detail === "Nuclear crisis" ? t("{{value}} days", { value: number(Math.max(remaining, otherCrisis)) }) : ""}</div>}
    {!detail && !assigned && !picking && <div>{t("A flight takes one day. You must confirm any use separately.")}</div>}
    {assigned && status === "ready" && !detail && !send && <div>{t(reset)}</div>}
    {!picking && <div className="oh-doctrine-actions">
      {assigned && button("recall", { wingId: assigned.id })}
      {detail === "No first use pledged" && button("withdraw")}
      {send}
    </div>}
  </div>;
}

function PolicyPanel({ world, game, member, opponents, aircraft, air, onMap, onFocus, onSelect, picking }) {
  const assigned = useMemo(() => assignedFlight(world, game.country), [world, game.country]);
  const status = flightStatus(assigned, game);
  const [tab, setTab] = useState("");
  const [selection, setSelection] = useState({});
  const [selectedService, setService] = useState("");
  const stock = inventory(member);
  const service = stock.stock[selectedService] ? selectedService : arsenalTypes.find(type => stock.stock[type]);
  const inactive = stock.inactive.includes(service);
  const [picked, setPicked] = useState(null);
  const [partner, setPartner] = useState("");
  const [open, setOpen] = useState(false);
  const [acknowledged, setAcknowledged] = useState(false);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const lock = useRef(false);
  const { running } = useCampaignClock({ coarse: true });
  const busy = useTurnRunning(open);
  const unseen = useUnseenEventIds().size > 0;
  const disabled = pending || busy || unseen || isSceneInProgress(world.activeInteractive);
  const actor = game.country;
  const id = getLibraryState()?.activeGameId;
  const today = game.gameDate;
  const remaining = crisisDays(world, actor, today);
  const damage = rebuilding(world.modernDayTrade, actor);
  const scenarioId = scenario();
  const partners = useMemo(() => open ? restraintPartners(world, actor, today) : [], [world, actor, open, today]);
  const selected = partners.includes(partner) ? partner : partners[0];
  const agreements = open ? restraintAgreements(world, actor) : [];
  const section = !member?.reserve ? "agreements" : tab === "flight" || (!tab && assigned) ? "flight"
    : tab === "agreements" && (partners.length || agreements.length) ? "agreements" : "inventory";
  const region = assigned?.mission.clearance.region || selection.region || "";
  useEffect(() => {
    onMap(open && section === "flight" ? region : null);
    return () => onMap(null);
  }, [open, section, region, onMap]);
  const incident = remaining ? reliefIncident(world, actor, today) : null;
  const upkeep = useMemo(() => open && member?.reserve ? deterrenceCost(world, actor, today) : null,
    [open, member, world, actor, today]);
  const preview = useMemo(() => picked && picked.id === id && nuclearReview(world, game, scenarioId, picked, air),
    [picked, id, world, game, scenarioId, air]);
  const fresh = Boolean(preview && preview.review === picked?.review);
  const irreversible = ["use", "disarm", "reduce"].includes(picked?.action);
  const affordable = preview?.relief?.affordable !== false;
  const cancel = () => { setPicked(null); setAcknowledged(false); };
  const propose = choice => {
    if (disabled || lock.current || !choice) return;
    if (running) campaignClock.pauseForDiplomacy();
    setAcknowledged(false);
    setMessage("");
    setPicked({ ...choice, id });
  };
  const submit = async () => {
    if (!fresh || !affordable || lock.current || disabled || !id || running || (irreversible && !acknowledged)) return;
    lock.current = true;
    setPending(true);
    try {
      const { nuclearPatch } = await import("../AI/nuclearDecision.js");
      const result = await mutateCanonicalTurnState(async latest => {
        if (id !== getLibraryState()?.activeGameId || isSharedMultiplayerSession() || isSimulationBusy() ||
            isSceneInProgress(latest.world.activeInteractive) || unseenEventIdsFor(latest.world).size) return null;
        let setting = null;
        if (["dispatch", "use"].includes(picked.action)) {
          const { forcesSettingNow } = await import("../AI/gameplayLazy.js");
          const { airOn, forcesOn } = await import("../AI/frontsGate.js");
          if (!forcesOn(latest.world) || !airOn()) return null;
          setting = await forcesSettingNow(latest);
          if (!setting?.air || !forcesOn(latest.world) || !airOn() || isSimulationBusy() ||
              id !== getLibraryState()?.activeGameId || isSharedMultiplayerSession()) return null;
        }
        return nuclearPatch(latest, picked, scenario(), t, name => countryLabel(latest.world, name), setting);
      }, { expectedGameId: id, preserveApprovedEvents: true, strictDocuments: true });
      if (result.skipped || result.published === false) setMessage(reset);
      else if (getLibraryState()?.activeGameId === id) {
        campaignClock.pauseForDiplomacy();
        if (picked.action === "use" || picked.action === "pledge") setTab("inventory");
        if (["recall", "use", "pledge"].includes(picked.action)) setSelection({});
        setMessage(["use", "accord", "relief", "reduce", "standDown", "restore", "dispatch", "recall"].includes(picked.action)
          ? policyLabels[picked.exchange ? "exchange" : picked.action] : "");
      }
    } catch {
      setMessage(reset);
    } finally {
      lock.current = false;
      setPending(false);
      cancel();
    }
  };

  const button = (action, other) => {
    const target = other?.country, warId = other?.war?.id ?? other?.warId;
    const args = { action, target, warId, wingId: other?.wingId, area: other?.area, region: other?.region, service: other?.service };
    if (!nuclearDecision(world, game, args, air) || (action === "relief" && !nuclearReview(world, game, scenarioId, args))) return null;
    return <button key={warId ? JSON.stringify([warId, target]) : action} type="button" className="oh-tap"
      data-oh-doctrine={action} data-oh-other={target} disabled={disabled} onClick={() => propose(nuclearReview(world, game, scenarioId, args, air))}>
      {t(action === "accord" ? "Review" : actions[action])}{target && action !== "accord" && <> · <bdi>{other.label || countryLabel(world, target)}</bdi></>}
    </button>;
  };
  return <details data-no-translate="" className="oh-doctrine" data-oh-part="command.deterrence"
    onToggle={event => {
      setOpen(event.currentTarget.open);
      if (!event.currentTarget.open && !lock.current) { cancel(); setMessage(""); }
    }}>
    <summary className="oh-tap"><span>{t(member ? "Nuclear arsenal" : "Nuclear deterrence")}</span>
      {assigned && <span className="oh-doctrine-note"> · {t(status === "ready" ? "Ready" : "Flight report")}</span>}
      {member && <span className="oh-doctrine-marks" aria-hidden="true">
        {Array.from({ length: member.capacity ?? RESERVE_MARKS }, (_, i) => <i key={i} data-full={i < member.reserve} />)}
      </span>}
    </summary>
    {open && <div className="oh-doctrine-body">
      {member && <div className="oh-service-line"><b>{t(posture(member))}</b>
        <span>{t("Reserve")} {reserveOf(member)}</span>
      </div>}
      {!picked && upkeep != null && <div className="oh-service-line">
        <span>{t("Cost per month")}</span>{cash(upkeep)}
      </div>}
      {remaining > 0 && <div className="oh-doctrine-warning">{t("Nuclear crisis")} · {t("{{value}} days", { value: number(remaining) })}</div>}
      {damage > 0 && !picked && <div className="oh-doctrine-effects">
        <div className="oh-service-line"><b>{t("Damaged industrial capacity")}</b>
          <bdi dir="ltr">{number(damage)}%</bdi></div>
        {t("Rebuild damaged capacity through Production. Reserves can cover shortages.")}
      </div>}
      {message && <div role="status">{t(message)}</div>}
      {!picked && <>
        {incident && <div className="oh-doctrine-actions">{button("relief", incident)}</div>}
        {member?.reserve > 0 && <div className="oh-arsenal-tabs" role="group" aria-label={t("Nuclear arsenal")}>
          {["inventory", "flight", ...(partners.length || agreements.length ? ["agreements"] : [])].map(view =>
            <button type="button" className="oh-tap" key={view} data-oh-doctrine={view} aria-pressed={section === view}
              onClick={() => { setTab(view); setMessage(""); }}>
              {t(view === "inventory" ? "Arsenal" : view === "flight" ? "Nuclear strike" : "Agreements")}
            </button>)}
        </div>}
        {section === "inventory" && <>
          <Inventory {...{ member, selected: service, select: setService, upkeep }} />
          <div>{t("Air reserves support flights. All active reserves count towards deterrence.")}</div>
          {member.pledged && <div className="oh-doctrine-actions">
            {button(inactive ? "restore" : "standDown", { service })}
            {button("reduce", { service })}
          </div>}
          {member.pledged && member.changed === today && <div>{t("You can review your pledge again tomorrow.")}</div>}
          <div className="oh-doctrine-actions oh-arsenal-pledge">
            {button(member.pledged ? "withdraw" : "pledge")}
            {button("disarm")}
          </div>
        </>}
        {section === "flight" && <>
          <FlightPlan {...{ world, actor, today, opponents, member, remaining, aircraft, air, assigned, status, button,
            selection, setSelection, onFocus, onSelect, picking, running, disabled }} />
          {member.pledged && member.changed === today && <div>{t("You can review your pledge again tomorrow.")}</div>}
          {!member.pledged && !picking && <div className="oh-doctrine-actions">{button("pledge")}</div>}
          <div>{t("Each use costs one reserve mark. Only one nuclear incident is possible per war.")}</div>
        </>}
        {section === "agreements" && <>
          {opponents.map(({ country, war }) => deterrentOf(world, country) &&
            <div className="oh-service-line" key={JSON.stringify([country, war.id])}>
              <bdi>{countryLabel(world, country)}</bdi><span>{t(posture(deterrentOf(world, country)))}</span>
            </div>)}
        {(partners.length > 0 || agreements.length > 0) && <div className="oh-doctrine-pacts">
          <strong>{t(policyLabels.accord)}</strong>
          {agreements.map(pact => <div key={pact.id} className="oh-service-line" data-oh-part="command.restraint">
            <bdi>{countryLabel(world, pact.parties.find(name => name !== actor))}</bdi>
            <span>{t("{{value}} days", { value: number(restraintDays(pact)) })}</span>
          </div>)}
          {partners.length > 0 && <div className="oh-doctrine-actions">
            <select className="oh-tap" aria-label={t("Country")} data-oh-doctrine="partner" value={selected}
              onChange={event => setPartner(event.target.value)} disabled={disabled}>
              {partners.map(name => <option key={name} value={name}>{countryLabel(world, name)}</option>)}
            </select>
            {button("accord", { country: selected })}
          </div>}
        </div>}
        </>}
      </>}
      {picked && <>
        {fresh ? <Consequences preview={preview} world={world} /> : <div role="alert">{t(reset)}</div>}
        {fresh && irreversible && <label>
          <input type="checkbox" checked={acknowledged} disabled={pending} data-oh-doctrine="consent"
            onChange={event => setAcknowledged(event.target.checked)} />
          {t("I understand this decision cannot be undone.")}
        </label>}
        <div className="oh-doctrine-actions">
          <button type="button" className="oh-tap" data-oh-doctrine="cancel" disabled={pending} onClick={cancel}>{t("Cancel")}</button>
          {fresh && <button type="button" className="oh-tap" data-oh-doctrine="confirm" data-danger={irreversible}
            disabled={disabled || running || !affordable || (irreversible && !acknowledged)}
            onClick={submit}>{t(picked.action === "accord" ? "Sign" : actions[picked.action])}</button>}
        </div>
      </>}
      {busy && <div>{t("A turn is running. This can be changed once it ends.")}</div>}
    </div>}
  </details>;
}

export function NuclearPolicy({ world, game, ...map }) {
  if (!world?.nuclearPolicy || !game?.country || isSharedGame(game) || isSharedMultiplayerSession()) return null;
  const member = deterrentOf(world, game.country);
  const opponents = nuclearOpponents(world, game.country);
  if (!member && !crisisDays(world, game.country, game.gameDate) &&
      !restraintAgreements(world, game.country).length && !restraintPartners(world, game.country, game.gameDate).length &&
      !opponents.some(option => deterrentOf(world, option.country))) return null;
  return <PolicyPanel key={game.country} {...{ world, game, member, opponents }} {...map} />;
}
