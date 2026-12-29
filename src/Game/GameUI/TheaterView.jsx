/*! Open Historia — branches of service in the war room. AGPL-3.0-or-later (see LICENSE). */
import React, { useEffect, useMemo } from "react";
import { uiString as t } from "../../runtime/translator.js";
import { concerns, concernOf } from "../Map/battleAlerts.js";
import { setWarRoom } from "../Map/warRoomStore.js";
import { coverage } from "./theaterData.js";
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
        return <button key={key} className="oh-tap" type="button" style={{ color: concern.color }} onClick={() => {
          select(units.map(u => u.id));
          onFocus(units.map(u => [u.lng, u.lat]));
        }}>{concern.symbol} {t(concern.label)} · {units.length}</button>;
      })}
    </div>
  );
  return <section data-no-translate="" data-oh-coverage="" className="oh-coverage">
    <strong>{t("Local balance")}</strong>
    <p>{t(domain === "sea" ? "Estimated share of nearby naval strength against visible enemies."
      : "Estimated air strength on mission against enemy aircraft within range.")}</p>
    {!zones.length && <p>{t(domain === "sea" ? "Deploy a fleet at sea to see patrol coverage." : "Assign a mission to see air coverage.")}</p>}
    {zones.map(zone => {
      const where = names.at(...zone.at);
      const label = where?.town || where?.region || zone.at.map(n => n.toFixed(2) + "°").join("  ");
      return <button key={zone.at.join(",")} className="oh-tap" type="button" title={t("Go to")} onClick={() => onFocus(zone.shape)}>
        <span>{label} · {zone.ids.length}</span>
        <b style={{ color: zone.color }}>{zone.balance === null ? "—" : zone.balance + "%"}</b>
      </button>;
    })}
  </section>;
};
