/*! Open Historia — branches of service in the war room. AGPL-3.0-or-later (see LICENSE). */
import React, { useEffect, useMemo, useState } from "react";
import { polityDisplayName } from "../../runtime/polityNames.js";
import { translateNow, lookupLabel, uiString as t } from "../../runtime/translator.js";
import { concerns, concernOf } from "../Map/battleAlerts.js";
import { setWarRoom } from "../Map/warRoomStore.js";
import { bands, coverage } from "./theaterData.js";
import { FieldButton } from "./RailHelp.jsx";
import "./theaterView.css";

export const TheaterTabs = ({ domain, navies, aircraft, select, counts }) => (
  <div data-no-translate="" role="group" aria-label={t("War Room")} className="oh-theater-tabs">
    {[["land", "Army"], ...(navies ? [["sea", "Navy"]] : []), ...(aircraft ? [["air", "Air force"]] : [])].map(([key, label]) =>
      <button key={key} type="button" className="oh-tap" aria-pressed={domain === key} data-oh-theater={key}
        onClick={() => select(key)}>{t(label)} <small>{counts[key]}</small></button>)}
  </div>
);

const areaLabels = zone => {
  if (zone.water) {
    const name = zone.name ? t(zone.name) : t("Open water");
    return { label: [name, zone.side ? t(zone.side) : ""].filter(Boolean).join(" · ") };
  }
  const country = polityDisplayName(zone.country) || zone.country;
  const label = lookupLabel(country) || country;
  if (!zone.name || zone.name === country) return { label };
  // Keep the full title in the list. Repeating the country for each
  // adjacent state can obscure the percentage and neighbouring labels.
  const shortLabel = translateNow(zone.name) || zone.name;
  return { label: shortLabel + " · " + label, shortLabel };
};

export const useCoverage = ({ domain, regional = false, region = "", posting = null, forces, player, enemies, types, view, battles, gameDate }) => {
  const [charts, setCharts] = useState(null);
  const [countries, showCountries] = useState(false);
  useEffect(() => {
    if (charts || domain === "land") return undefined;
    let active = true;
    import("./theaterAreas.js").then(reader => { if (active) setCharts(reader); })
      .catch(() => { if (active) setCharts({ unavailable: true }); });
    return () => { active = false; };
  }, [charts, domain]);
  const zones = useMemo(() => {
    if (domain === "land" || !forces || !view?.atlas || !charts?.operationalMap) return null;
    const chart = charts.operationalMap(view, domain === "air" && countries && !regional);
    const data = domain === "regions" ? { domain, regional: true, zones: [], sectors: [] }
      : coverage({ domain, forces, player, types, enemies, measure: view.atlas.measure, chart, battles, gameDate });
    // Preserve region boundaries for land and fleet orders without
    // drawing an air balance on a branch which does not use it.
    const borders = regional && domain !== "air" ? [player, ...enemies].flatMap(country =>
      chart.facing(country, "air").flatMap(area => area.polygons.flat())) : null;
    return { ...data, chart, borders, zones: data.zones.map(zone => ({ ...zone, ...areaLabels(zone) })) };
  }, [domain, forces, player, types, view, charts, countries, regional, battles, enemies, gameDate]);
  useEffect(() => {
    // The full campaign chart is needed by the picker only. The coverage
    // polygons already contain the individual administrative boundaries.
    const { chart, ...layers } = zones ?? {};
    const picked = region && chart?.region(region);
    const selection = picked ? { selection: picked.outlines(), label: translateNow(picked.name), at: picked.at } : {};
    setWarRoom({ coverage: zones ? { ...layers, ...selection, ...(regional && { chart, posting }) } : null });
    return () => setWarRoom({ coverage: null });
  }, [zones, region, regional, posting]);
  if (domain === "land") return null;
  return { ...zones, countries, showCountries, loading: !zones, unavailable: charts?.unavailable };
};

export const TheaterView = ({ domain, zones, mine, onFocus, select }) => {
  if (!zones) return (
    <div data-no-translate="" className="oh-field-alerts">
      {Object.entries(concerns).map(([key, concern]) => {
        const units = mine.filter(unit => concernOf(unit) === key);
        if (!units.length) return null;
        return <FieldButton key={key} data-oh-field-alert={key} advice={t(concern.advice)} style={{ color: concern.color }} onClick={() => {
          select(units.map(u => u.id));
          onFocus(units.map(u => [u.lng, u.lat]));
        }}>{concern.symbol} {t(concern.label)} · {units.length}</FieldButton>;
      })}
    </div>
  );
  if (zones.loading) return <p role="status">{t(zones.unavailable ? "Map unavailable" : "Loading map")}</p>;
  const places = zones.zones;
  const present = new Set(places.map(z => z.band));
  return <section data-no-translate="" data-oh-coverage="" className="oh-coverage">
    <div className="oh-coverage-title">
      <strong>{t(domain === "sea" ? "Sea control" : "Air control")}</strong>
      <small>{t("Estimated control")}</small>
    </div>
    {domain === "air" && <div className="oh-area-switch" role="group" aria-label={t("Air control")}>
      {[[false,"States and regions"], [true,"Countries"]].map(([value, name]) =>
        <button key={name} type="button" className="oh-tap" aria-pressed={zones.countries === value}
          data-oh-air-scale={value ? "country" : "region"} onClick={() => zones.showCountries(value)}>{t(name)}</button>)}
    </div>}
    <p>{t("Control depends on active forces, area size and visible opposition. Red marks gaps in your cover.")}</p>
    <div className="oh-coverage-legend">
      {Object.entries(bands).filter(([key]) => present.has(key)).map(([key, band]) => <span key={key}>
        <i style={{ backgroundColor: band.color }} />{t(band.label)}
      </span>)}
    </div>
    {!places.some(zone => zone.own) && <p>{t(domain === "sea" ? "Deploy a fleet at sea to see patrol coverage." : "Assign a mission to see air coverage.")}</p>}
    <div className="oh-coverage-places">
      {places.map(zone => {
        const band = bands[zone.band];
        return <button key={zone.key} className="oh-tap" type="button" title={t("Go to")} onClick={() => onFocus(zone.shape)}
          data-oh-area={zone.key} data-fighting={zone.fighting}>
          <span><bdi>{zone.label}</bdi>
            <small>{t(domain === "sea" ? "Fleets" : "Wings")} · {zone.ids.length}
              {zone.own && <> · {t("Strength")} {zone.strength}%</>}
              {zone.opposition > 0 && <> · {t("Opponents")} {zone.opposition}</>}
            </small>
            {zone.fighting && <small className="oh-area-battle">{t("Combat reported")}</small>}
          </span>
          <b style={{ color: band.text }}>{zone.band === "quiet" ? "—" : zone.balance + "%"}<small>{t(band.label)}</small></b>
        </button>;
      })}
    </div>
  </section>;
};
