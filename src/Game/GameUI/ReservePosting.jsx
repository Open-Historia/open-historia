/*! Open Historia — the player's reserve postings. AGPL-3.0-or-later. */
import React from "react";
import { addGameDays } from "../../runtime/gameDates.js";
import { arsenalLabels, arsenalTypes, inventory, postOf, travelling } from "../../runtime/nuclearArsenal.js";
import { reserveBranch, reserveEnabled, reserveLocation, unitPosition } from "../../runtime/reservePosts.js";
import { commanderLeads } from "../AI/advisorAutopilot.js";
import { getStoredLanguage } from "../../runtime/i18n.js";
import { translateNow, uiString as t } from "../../runtime/translator.js";

const number = n => n.toLocaleString(getStoredLanguage() || undefined);
export const unitLabel = row => row?.name || row?.id;
export const reserveName = (service, site) => service === "land" ? translateNow(site.name) || site.name : unitLabel(site);
export const reserveDate = row => addGameDays(row.date, 1);
export const noFleet = "No available fleet. Check the Navy tab.";
export const noWing = "No available wing. Check the Air force tab.";
export const noPost = "This posting is unavailable. Transfer the reserve.";
export const homeReserve = "National reserve";
export const onlyHome = "Select a region your country owns and controls.";
export const movingRule = "A transfer takes one day. The reserve is unavailable until it arrives.";
export const postingRule = "The commander can move reserves. Only you can approve their use.";
export const handBack = "A manual transfer returns this service to your control.";

export function ServiceChoice({ member, service, select, mark, choose, today, locked }) {
  const { stock, inactive } = inventory(member);
  return <div className="oh-post-choice">
    <div className="oh-arsenal-tabs" role="group" aria-label={t("Nuclear arsenal")}>
      {arsenalTypes.map(type => <button key={type} type="button" className="oh-tap" data-oh-service={type}
        disabled={locked || !stock[type]} aria-pressed={type === service} onClick={() => select(type)}>
        {t(arsenalLabels[type])} <bdi>{number(stock[type])}</bdi>
        {inactive.includes(type) && <small>{t("Off duty")}</small>}
      </button>)}
    </div>
    {stock[service] > 1 && <div className="oh-reserve-unit" role="group" aria-label={t("Reserve")}>
      <span>{t("Reserve")}</span>
      {Array.from({ length: stock[service] }, (_, i) => {
        const rank = i + 1, moving = travelling(postOf(member, service, rank), today);
        return <button key={rank} type="button" className="oh-tap" data-oh-mark={rank}
          data-moving={moving} title={t(moving ? "In transit" : "Reserve")} disabled={locked}
          aria-pressed={mark === rank} onClick={() => choose(rank)}>{number(rank)}</button>;
      })}
    </div>}
  </div>;
}

export function PostingLine({ desk, service, member, mark, today, onFocus, forces }) {
  const row = postOf(member, service, mark);
  const post = reserveLocation(desk, service, row?.post);
  const moving = travelling(row, today);
  const previous = moving && reserveLocation(desk, service, row.from);
  const label = post ? reserveName(service, post) : row?.post ? t("Not available") : t(homeReserve);
  const at = service === "land" ? post?.at : unitPosition(forces, post, service);
  return <div data-oh-part="command.post" className="oh-doctrine-effects">
    <div className="oh-service-line">
      <strong>{t(moving ? "In transit" : "Location")}</strong>
      <bdi>{moving && <>{previous ? reserveName(service, previous) : t(homeReserve)} → </>}{label}</bdi>
    </div>
    {(moving || at) && <div className="oh-service-line">
      {moving && <bdi dir="ltr">{reserveDate(row)}</bdi>}
      {at && <button type="button" className="oh-tap" data-oh-doctrine="locate"
        onClick={() => onFocus(service === "land" ? post.outlines().flat() : [at], service)}>{t("Show on map")}</button>}
    </div>}
  </div>;
}

export function ReservePosting({ game, desk, service, member, mark, onSelect, onFocus, forces, button,
  draft, setDraft, disabled, picking, available, assigned, pause }) {
  const today = game.gameDate;
  const row = postOf(member, service, mark);
  const moving = travelling(row, today);
  const led = commanderLeads(game)[reserveBranch[service]];
  const inactive = inventory(member).inactive.includes(service);
  const current = row?.post || "";
  const land = service === "land";
  const places = (land ? [] : service === "air" ? desk?.wings : desk?.ships) || [];
  const choices = places.filter(item => item.id !== current && !item.mission?.clearance && !item.rebase && !item.board);
  const desired = land ? draft?.id : choices.find(row => row.id === draft?.id)?.id || choices[0]?.id;
  const destination = desired && reserveLocation(desk, service, desired);
  const choose = () => {
    if (picking) return onSelect(null);
    pause();
    onSelect(id => setDraft({ id }));
  };
  const problem = !available ? "Not available" : !desk ? "Loading…" : inactive ? "Off duty"
    : !reserveEnabled(desk, service) ? service === "air" ? "Air force unavailable." : "Navy unavailable."
    : assigned && service === "air" ? "Recall the flight before moving this reserve."
    : moving ? movingRule
    : !land && !places.length ? service === "air" ? noWing : noFleet : "";
  return <div className="oh-flight-plan" data-oh-part="command.postings">
    <PostingLine {...{ desk, service, member, mark, today, onFocus, forces }} />
    <div className="oh-service-line"><b>{t("Command")}</b>
      <span>{t(led ? "Commander" : "You")}</span></div>
    {problem && <div role="status">{t(problem)}</div>}
    {!problem && <>
      {land ? <>
        <button type="button" data-oh-doctrine="home" className="oh-tap oh-region-choice" aria-pressed={picking}
          disabled={!picking && disabled} onClick={choose}>{t(picking ? "Cancel" : "Select region")}</button>
        {!destination && <div role="status" className={draft && !picking ? "oh-doctrine-warning" : ""}>{t(onlyHome)}</div>}
      </> : <>
        {choices.length > 0 && <label>{t(service === "air" ? "Wing" : "Fleet")}
          <select className="oh-tap" data-oh-doctrine="station" value={desired} disabled={disabled}
            onChange={event => setDraft({ id: event.target.value })}>
            {choices.map(unit => <option key={unit.id} value={unit.id}>{unitLabel(unit)}</option>)}
          </select>
        </label>}
        <div>{t("The reserve moves with its assigned unit.")}</div>
      </>}
    </>}
    {!picking && !moving && !inactive && reserveEnabled(desk, service) && <div className="oh-doctrine-actions">
      {!problem && destination && desired !== current && button("move", { service, mark, post: desired,
        label: reserveName(service, destination) })}
      {current && button("move", { service, mark, post: "", label: t(homeReserve) })}
    </div>}
    <div>{t(postingRule)}</div>
  </div>;
}
