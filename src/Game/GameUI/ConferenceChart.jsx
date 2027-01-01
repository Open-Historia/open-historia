/*! Open Historia — choose a province on the map or in the searchable list. AGPL-3.0-or-later. */
import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { downloadScenarioJsonAsset, useLibraryState } from "../../runtime/library.js";
import { getStoredLanguage } from "../../runtime/i18n.js";
import { uiString as t } from "../../runtime/translator.js";
import { getActiveEconomicDisplayCurrency, subscribeEconomicDisplayCurrency } from "../../runtime/economicDisplayCurrency.js";
import { factoryTitle } from "../../runtime/industryOrders.js";
import { factoryRegions } from "../../runtime/factoryRegions.js";
import { plantKinds } from "../../runtime/factoryAtlas.js";
import { countryLabel } from "./countryLabel.js";
import { AnnualValue } from "./IndustrySummary.jsx";
import { FactoryIcon } from "./FactoryIcon.jsx";
import { PeaceRegions } from "./PeaceRegions.jsx";
import { regionText } from "./peaceRegions.js";
import { assetSchedule, changeProvince, claimant, invertClaims } from "./conferenceTerms.js";
import { chartLayout, conferenceMap, mapView } from "./conferenceMap.js";

const colours = ["#e6b75a", "#69cbc7", "#df8873", "#9ab976", "#88b4de", "#cca58e"];
const colour = (review, name) => colours[review.ranked.indexOf(name) % colours.length];
const full = mapView(1);
const none = [];
export const conferenceBadge = (review, name) => <i className="oh-conference-ink" style={{ backgroundColor: colour(review, name) }} />;

// Keep only the outlines for this country. Closing the report releases
// them. The scenario preview never supplies game state or map ids.
export function useConferenceShapes(areas) {
  const { activeGame, runtimeScenario } = useLibraryState();
  const scenario = activeGame?.scenarioId || runtimeScenario?.id;
  const [shapes, setShapes] = useState(null);
  const scope = JSON.stringify([scenario, activeGame?.id, areas]);
  useEffect(() => {
    if (!scenario) return;
    let current = true;
    const ids = new Set(JSON.parse(scope)[2]);
    if (!ids.size) return;
    downloadScenarioJsonAsset(scenario, "regionsGeojson", { coarse: true }).then(map => {
      if (current) setShapes({ scope, value: chartLayout(conferenceMap(map, ids)) });
    }).catch(() => { if (current) setShapes({ scope, value: none }); });
    return () => { current = false; };
  }, [scope, scenario]);
  return shapes?.scope === scope ? shapes.value : scenario && areas?.length ? null : none;
}

function SiteFigures({ area, currency, share = 1 }) {
  if (!area) return null;
  const digits = new Intl.NumberFormat(getStoredLanguage(), { maximumSignificantDigits: 4 });
  return <span className="oh-conference-plants">
    {plantKinds.map(key => <span key={key} title={t(factoryTitle[key])}>
      <FactoryIcon kind={key} /><span className="oh-conference-sr">{t(factoryTitle[key])} </span>{digits.format(area[key] * share)}
    </span>)}
    {area.output != null && <span title={t("Annual output")}>
      <AnnualValue value={area.output} currency={currency} />
    </span>}
  </span>;
}

// One table for the draft, its final review and the province inspector.
// A different display currency must change all three at once.
export function ConferenceAssets({ world, review, claims, regions, shapes, update, blocked, editing }) {
  const currency = useSyncExternalStore(subscribeEconomicDisplayCurrency, getActiveEconomicDisplayCurrency);
  const sheet = useMemo(() => assetSchedule(world, review, claims), [world, review, claims]);
  return <>
    {editing && regions && <ProvinceChart legend={review} holder={id => claimant(review, id)} country={review.loser}
      count={review.count} claims={claims} selection={regions.theirs} choices={regions.choices} shapes={shapes}
      update={update} blocked={blocked} sites={sheet?.regions} currency={currency} />}
    {sheet && (!editing || claims.size > 0) && <div className="oh-conference-assets" data-no-translate="">
      <strong>{t("Industry after peace")}</strong>
      {sheet.countries.map(row => <div key={row.name} className="oh-conference-level">
        <span>{conferenceBadge(review, row.name)}<bdi>{countryLabel(row.name)}</bdi> · {row.count}</span>
        <SiteFigures area={row} currency={currency} />
      </div>)}
      <small>{plantKinds.map(key => t(factoryTitle[key])).join(" · ")}
        {sheet.countries[0]?.output != null && <> · {t("Annual output at current rates in {{country}}", { country: countryLabel(review.loser) })}</>}</small>
    </div>}
  </>;
}

// Each direction has its own draft. Only the active side's controls
// are shown, and only while the map is open.
export function TreatyMap({ world, viewer, enemy, regions, patch, blocked, draft, fieldStyle }) {
  const [side, setSide] = useState("");
  const ours = side === "ours";
  const from = ours ? viewer : enemy, to = ours ? enemy : viewer;
  const choices = ours ? regions?.ownChoices : regions?.choices;
  const count = key => regions ? regions[key].refs.length : (regionText(draft[key]) ? 1 : 0);
  const total = count("theirs") + count("ours");
  const open = regions?.ours.invalid || (!count("theirs") && count("ours")) ? "ours" : "theirs";
  const update = next => patch({ [side]: next });
  const legend = { ranked: [viewer, enemy] };
  const button = (key, country, receiver, count) => <button type="button" className="oh-tap" disabled={blocked}
    aria-pressed={side === key} data-transfer={key} onClick={() => setSide(key)}>
    <bdi>{countryLabel(country)}</bdi> → {conferenceBadge(legend, receiver)}
    <bdi>{countryLabel(receiver)}</bdi>{count > 0 && <b> · {count}</b>}
  </button>;
  return <div data-no-translate="" className="oh-treaty-picker">
    <button type="button" className="oh-tap" data-oh-part="diplomacy.chooseRegions" aria-expanded={!!side}
      onClick={() => setSide(side ? "" : open)}>
      <span>{t("Choose on map")}{regions && total > 0 && <b> · {total}</b>}</span> <span aria-hidden="true">{side ? "▴" : "▾"}</span>
    </button>
    {side && <>
      <div className="oh-treaty-direction">
        {button("theirs", enemy, viewer, count("theirs"))}
        {button("ours", viewer, enemy, count("ours"))}
      </div>
      {regions ? <React.Fragment key={side}>
        <TransferChart world={world} choices={choices} selection={regions[side]} from={from} to={to}
          legend={legend} blocked={blocked} update={update} />
        <PeaceRegions label={t("Search regions")} selection={regions[side]} blocked={blocked} update={update} style={fieldStyle} />
      </React.Fragment> : <>
        <small role="status">{t("Map unavailable")}</small>
        <input data-oh-part="diplomacy.peaceField" aria-label={t("Search regions")} placeholder={t("Search regions")}
          value={regionText(draft[side])} disabled={blocked} onChange={event => update(event.target.value)} style={fieldStyle} />
      </>}
    </>}
  </div>;
}

function TransferChart({ world, choices, selection, from, to, legend, blocked, update }) {
  const shapes = useConferenceShapes(choices.entries.map(row => row.id).sort());
  const sites = factoryRegions(world)?.areas;
  const claims = new Map();
  for (const ref of selection.refs) {
    const row = choices.known(ref);
    if (row) claims.set(row.id, to);
  }
  return <ProvinceChart legend={legend} holder={() => from} country={from} count={choices.entries.length}
    choices={choices} selection={selection} claims={claims} shapes={shapes} update={update} blocked={blocked}
    sites={sites} exchange />;
}

function ProvinceChart({ legend, holder, country, count, claims, selection, choices, shapes, update, blocked, sites, currency, exchange }) {
  const [hover, setHover] = useState("");
  const [view, setView] = useState(full);
  const drag = useRef(null);
  const changed = useRef(false);
  const rows = useMemo(() => new Map(choices.entries.map(row => [row.id, row])), [choices]);
  const active = rows.get(hover) ?? (selection.query && selection.matches.length ? selection.matches[0] : selection.selected.at(-1));
  const heldBy = active ? holder(active.id) : "";
  const recipient = claims.get(active?.id);
  const zoom = scale => {
    const target = scale > view.scale && shapes?.find(row => row.id === active?.id);
    setView(mapView(scale, target?.focus || view.focus));
  };
  const pick = id => {
    if (blocked || !rows.has(id) || changed.current) return;
    setHover(id);
    update(changeProvince(selection, rows.get(id)));
  };
  const grab = event => {
    if (event.button !== 0 || !event.isPrimary) return;
    changed.current = false;
    if (view.scale === 1) return;
    const ctm = event.currentTarget.getScreenCTM();
    if (!ctm?.a) return;
    drag.current = { x: event.clientX, y: event.clientY, zoom: ctm.a, view, id: event.pointerId };
  };
  const move = event => {
    const start = drag.current;
    if (start?.id !== event.pointerId) return;
    const dx = event.clientX - start.x, dy = event.clientY - start.y;
    if (!changed.current && Math.hypot(dx, dy) < 4) return;
    if (!changed.current) event.currentTarget.setPointerCapture(event.pointerId);
    changed.current = true;
    setView(mapView(start.view.scale, [start.view.focus[0] - dx / start.zoom, start.view.focus[1] - dy / start.zoom]));
  };
  const release = () => { drag.current = null; };
  const actions = [
    [t("Zoom in"), "+", () => zoom(view.scale * 2), view.scale >= 12],
    [t("Zoom out"), "−", () => zoom(view.scale / 2), view.scale <= 1],
    [t("Reset"), "⤢", () => setView(full), view.scale <= 1],
  ];
  return <div data-no-translate="" className="oh-conference-chart" data-oh-part={exchange ? "diplomacy.provinces" : "warReport.provinces"}>
    {!shapes?.length && <div className="oh-conference-inspect" role="status">{shapes ? t("Map unavailable") : t("Loading map…")}</div>}
    {shapes?.length > 0 && <div className="oh-conference-map">
      <svg viewBox={view.box} data-zoomed={view.scale > 1} role="img" aria-label={t("Regions")}
        onPointerDown={grab} onPointerMove={move} onPointerUp={release} onPointerCancel={release}
        onLostPointerCapture={release} onPointerLeave={e => { if (!changed.current) release(); if (e.pointerType === "mouse") setHover(""); }}>
        {shapes.filter(row => row.frame).map(row => <rect key={"inset-" + row.id} {...row.frame} rx="3"
          fill="#19282b" stroke="#648085" strokeDasharray="3 4" vectorEffect="non-scaling-stroke" />)}
        {shapes.map(({ id, path, transform }) => {
          const seat = holder(id), name = claims.get(id);
          return <path key={id} d={path} transform={transform} fillRule="evenodd" vectorEffect="non-scaling-stroke"
            data-picked={!!name} data-focus={active?.id === id} data-return={!seat} data-split={rows.get(id)?.share < 1}
            fill={colour(legend, name || seat) ?? "#26383c"} fillOpacity={name ? 1 : .34}
            onPointerEnter={() => { if (!drag.current) setHover(id); }}
            onClick={() => pick(id)} />;
        })}
      </svg>
      <div className="oh-conference-zoom">
        {actions.map(([label, icon, click, disabled]) => <button key={icon} type="button" disabled={disabled}
          aria-label={label} title={label} onClick={click}>{icon}</button>)}
      </div>
    </div>}
    {shapes?.length > 0 && <div className="oh-conference-inspect">
      {heldBy ? <>
        <span><bdi>{active.text}</bdi> · {conferenceBadge(legend, heldBy)}
          <bdi>{countryLabel(heldBy)}</bdi> → {conferenceBadge(legend, recipient)}
          <bdi>{countryLabel(recipient || country)}</bdi></span>
        <SiteFigures area={sites?.get(active.id)} share={active.share} currency={currency} />
      </> : <span>{t("Choose a region on the map or search by name.")}</span>}
    </div>}
    <div className="oh-conference-tools">
      <b>{t("Selected")} · {claims.size} / {count}</b>
      <button type="button" disabled={blocked || selection.invalid || !choices.entries.length}
        onClick={() => update(invertClaims(selection, choices))}>{t("Invert selection")}</button>
      <button type="button" disabled={blocked || !(selection.query || selection.picked.length)}
        onClick={() => update({ picked: [], query: "" })}>{exchange ? t("Clear selection") : t("Return all")}</button>
    </div>
  </div>;
}
