/*! Open Historia — branches of service in the war room. AGPL-3.0-or-later (see LICENSE). */
import React, { useEffect, useMemo } from "react";
import { translateNow, uiString as t } from "../../runtime/translator.js";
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

export const useCoverage = ({ domain, forces, player, enemies, types, measure }) => {
  const zones = useMemo(() => domain === "land" || !forces ? null : coverage({ domain, forces, player, types, measure, enemies }),
    [domain, forces, player, types, measure, enemies]);
  useEffect(() => {
    setWarRoom({ coverage: zones });
    return () => setWarRoom({ coverage: null });
  }, [zones]);
  return zones;
};

export const TheaterView = ({ domain, zones, mine, names, onFocus, select }) => {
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
  const places = zones.zones;
  return <section data-no-translate="" data-oh-coverage="" className="oh-coverage">
    <div className="oh-coverage-title">
      <strong>{t(domain === "sea" ? "Patrol coverage" : "Air coverage")}</strong>
      {places.length > 0 && <small>{t("Local balance")}</small>}
    </div>
    <p>{t("Coverage depends on strength, distance and visible opposition.")}</p>
    <div className="oh-coverage-legend">
      {Object.entries(bands).map(([key, band]) => <span key={key}>
        <i style={{ backgroundColor: band.color }} />{t(band.label)}
      </span>)}
      <span><i />{t("Outside range")}</span>
    </div>
    {!places.some(zone => zone.own) && <p>{t(domain === "sea" ? "Deploy a fleet at sea to see patrol coverage." : "Assign a mission to see air coverage.")}</p>}
    <div className="oh-coverage-places">
      {places.map(zone => {
        const where = names.at(...zone.at);
        const label = translateNow(where?.town || where?.region) || zone.at.map(n => n.toFixed(2) + "°").join("  ");
        const band = bands[zone.band];
        return <button key={zone.at.join(",")} className="oh-tap" type="button" title={t("Go to")} onClick={() => onFocus(zone.shape)}>
          <span>{label}{zone.ids.length > 1 && " × " + zone.ids.length}
            <small><span style={zone.own && zone.strength < 40 ? { color: bands.weak.text } : undefined}>
              {t("Strength")} {zone.strength}%
            </span> · {t("Radius")} {t("{{value}} km", { value: Math.round(zone.radius) })}</small>
          </span>
          <b style={{ color: band.text }}>{zone.balance}%<small>{t(band.label)}</small></b>
        </button>;
      })}
    </div>
  </section>;
};
