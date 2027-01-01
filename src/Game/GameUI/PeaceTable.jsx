/*! Open Historia — the front and the proposed date in a negotiation. AGPL-3.0-or-later. */
import React, { useMemo, useSyncExternalStore } from "react";
import { peaceProjection } from "../AI/warAndPeace.js";
import { plantKinds } from "../../runtime/factoryAtlas.js";
import { factoryTitle } from "../../runtime/industryOrders.js";
import { FactoryIcon } from "./FactoryIcon.jsx";
import { getPrimedScenarioRegionCatalog } from "../../runtime/assets.js";
import { warPolityKey, warSideOf } from "../../runtime/warRecord.js";
import { watchCatalog } from "./PeaceRegions.jsx";
import { peaceContext } from "../AI/peaceGround.js";
import { CEASEFIRE_PERIODS, ceasefireDaysLeft, validCeasefire } from "../../runtime/ceasefire.js";
import { addGameDays, formatGameDateShort } from "../../runtime/gameDates.js";
import { getStoredLanguage } from "../../runtime/i18n.js";
import { countryLabel as place } from "./countryLabel.js";
import { uiString as t } from "../../runtime/translator.js";
import { getActiveEconomicDisplayCurrency, subscribeEconomicDisplayCurrency } from "../../runtime/economicDisplayCurrency.js";
import { cashLabel } from "./countryAccounts.js";
import { reparationQuote } from "./peaceDraft.js";
import "./peaceTable.css";

const when = date => formatGameDateShort(date, getStoredLanguage());

// Read the same base map as the leader. A sparse override table alone
// cannot tell either party how much of a country has been occupied.
export function OccupiedGround({ world, war, viewer, enemy }) {
  const catalog = useSyncExternalStore(watchCatalog, getPrimedScenarioRegionCatalog, () => null);
  const rows = useMemo(() => {
    const ours = warSideOf(war, viewer), theirs = warSideOf(war, enemy);
    if (!world || !war?.id || !ours || !theirs || ours === theirs) return [];
    const ground = peaceContext(world, { catalog });
    if (!ground.complete) return [];
    return [viewer, enemy].map(name => {
      const members = new Map([[warPolityKey(name), name]]);
      for (const ally of war[warSideOf(war, name) === "A" ? "sideA" : "sideB"]) {
        const key = warPolityKey(ally);
        if (key && !members.has(key)) members.set(key, ally);
      }
      const { taken, total } = ground.read(war.id, name, { coalition: true });
      return { names: [...members.values()], taken, total, share: total > 0 ? taken / total : 0 };
    });
  }, [world, war, viewer, enemy, catalog]);
  if (!rows.length || rows.some(row => !row.total)) return null;
  const locale = getStoredLanguage();
  const names = new Intl.ListFormat(locale, { type: "conjunction" });
  const percent = new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 1 });
  const count = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
  return <div data-no-translate="" className="oh-peace-ground">
    <strong>{t("Enemy regions captured")}</strong>
    {rows.map(({ names: members, taken, total, share }, index) => <div key={members[0]} data-captures={index ? "theirs" : "ours"}>
      <bdi>{names.format(members.map(place))}</bdi>
      <bdi dir="ltr">{count.format(taken)} / {count.format(total)}</bdi>
      <bdi>{percent.format(share)}</bdi>
      <span aria-hidden="true"><i style={{ width: (100 * share) + "%" }} /></span>
    </div>)}
    {rows.some(({ taken }) => Math.abs(taken - Math.round(taken)) > .00001) &&
      <small>{t("Divided regions count in proportion to control.")}</small>}
  </div>;
}

// Free text, dates and money do not change a border. Only project a new
// settlement when the map, the parties or a territorial clause changes.
export function useProposedBorders(world, war, from, to, terms, shared = false) {
  const territory = terms?.territory;
  const annexed = terms?.annexed?.country;
  const by = terms?.annexed?.by;
  const cessions = JSON.stringify(terms?.cessions ?? []);
  const regions = getPrimedScenarioRegionCatalog();
  return useMemo(() => {
    if (!world || !war || !territory || !from || !to || shared) return null;
    return peaceProjection(world, war, { from, to, regions: regions ?? [], details: true,
      terms: { territory, cessions: JSON.parse(cessions), ...(annexed && { annexed: { country: annexed, by } }) } });
  }, [world, war, from, to, shared, territory, cessions, annexed, by, regions]);
}

export function ProposedBorders({ plan }) {
  if (!plan) return null;
  const changed = plan.rows.filter(row => row.before !== row.after || row.acquired || row.ceded);
  if (!changed.length) return null;
  const digits = new Intl.NumberFormat(getStoredLanguage(), { maximumSignificantDigits: 6 });
  const signed = new Intl.NumberFormat(getStoredLanguage(), { signDisplay: "exceptZero", maximumSignificantDigits: 5 });
  const productive = changed.some(row => row.sites && plantKinds.some(kind => row.sites[kind]));
  const change = n => n > 0 ? "gain" : n < 0 ? "loss" : "even";
  return <div data-no-translate="" className="oh-peace-titles" aria-live="polite">
    <strong>{t("Regions before and after peace")}</strong>
    {changed.map(row => <span key={row.name}>
      <bdi>{place(row.name)}</bdi>
      <bdi dir="ltr" data-change={change(row.after - row.before)}>
        {digits.format(row.before)} → {digits.format(row.after)}
        {!!row.acquired && !!row.ceded && <> ({signed.format(row.acquired)} / {signed.format(-row.ceded)})</>}
      </bdi>
      {productive && row.sites && <span className="oh-peace-factories">
        {plantKinds.map(kind => <span key={kind} title={t(factoryTitle[kind])}>
          <FactoryIcon kind={kind} /><span className="oh-conference-sr">{t(factoryTitle[kind])} </span>
          <bdi dir="ltr" data-change={change(row.sites[kind])}>{signed.format(row.sites[kind])}</bdi>
        </span>)}
      </span>}
    </span>)}
    {productive && <small>{plantKinds.map(kind => t(factoryTitle[kind])).join(" · ")}</small>}
  </div>;
}

export function CeasefireNotice({ war, date }) {
  const left = ceasefireDaysLeft(war, date);
  if (!(left > 0)) return null;
  return <div className="oh-truce-note" data-no-translate="" data-ceasefire-until={war.ceasefireUntil}>
    <strong>{t("Ceasefire")}</strong>
    <b>{t("Days left · {{days}}", { days: left })}</b>
    <span>{t("Fighting may resume on {{date}}.", { date: when(war.ceasefireUntil) })}</span>
  </div>;
}

export function PeaceChoice({ draft, patch, date, disabled }) {
  const days = Number(draft.days);
  const until = validCeasefire({ ceasefireDays: days }) && date && when(addGameDays(date, days));
  return <div data-no-translate="" className="oh-peace-choice">
    <div role="group" aria-label={t("Propose peace")}>
      {[false, true].map(pause => <button key={String(pause)} type="button" className="oh-tap-row"
        data-ceasefire={String(pause)} disabled={disabled} aria-pressed={draft.pause === pause}
        onClick={() => patch({ pause })}>
        {pause ? t("Ceasefire") : t("Peace treaty")}
      </button>)}
    </div>
    {draft.pause && <>
      <div className="oh-truce-note">
        <span>{t("Both sides hold their positions. Borders stay unsettled.")}</span>
        <span>{t("No new reparations or change of government.")}</span>
      </div>
      <label className="oh-truce-length"><strong>{t("Duration in days")}</strong>
        <input aria-label={t("Duration in days")} inputMode="numeric" type="number" min={1} max={365}
          value={draft.days} disabled={disabled} onChange={event => patch({ days: event.target.value })} />
      </label>
      <div role="group" aria-label={t("Duration in days")}>
        {CEASEFIRE_PERIODS.map(period => <button type="button" className="oh-tap-row"
          key={period} disabled={disabled} aria-pressed={period === days} data-days={period}
          onClick={() => patch({ days: period })}>{period}</button>)}
      </div>
      {until && <span>{t("If signed today, fighting may resume on {{date}}.", { date: until })}</span>}
    </>}
  </div>;
}

export function ReparationPreview({ world, payment }) {
  const currency = useSyncExternalStore(subscribeEconomicDisplayCurrency, getActiveEconomicDisplayCurrency);
  const quote = reparationQuote(world, payment);
  if (!quote) return null;
  const amount = value => {
    const { text, exact } = cashLabel(value, currency);
    return <bdi dir="ltr" title={exact}>{text}</bdi>;
  };
  return <div data-no-translate="" className="oh-peace-quote">
    <strong>{t("Reparations at current GDP")}</strong>
    <div><bdi>{place(payment.payer)}</bdi> → <bdi>{place(payment.receiver)}</bdi></div>
    <dl>
      {quote.days > 30 && <div><dt>{t("30 days")}</dt><dd>{amount(quote.month)}</dd></div>}
      {quote.days > 365 && <div><dt>{t("1 year")}</dt><dd>{amount(quote.year)}</dd></div>}
      <div><dt>{payment.days ? t("Days left · {{days}}", { days: quote.days }) : t("Full term")}</dt><dd>{amount(quote.remainder)}</dd></div>
    </dl>
  </div>;
}
