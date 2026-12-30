/*! Open Historia — manpower and the cost of each war. AGPL-3.0-or-later. */
import React from "react";
import { getStoredLanguage } from "../../runtime/i18n.js";
import { polityDisplayName } from "../../runtime/polityNames.js";
import { lookupLabel, uiString as t } from "../../runtime/translator.js";
import { nameKey } from "../../runtime/forces/parties.js";
import "./servicePanel.css";

const format = value => value.toLocaleString(getStoredLanguage() || undefined);
const place = code => {
  const name = polityDisplayName(code);
  return lookupLabel(name) || name;
};

export function ServicePanel({ service, people, capacity, details = false }) {
  if (!service) return null;
  const { available, queued, coming, serving, size, units } = service;
  const finite = Number.isFinite(available);
  const figures = [
    ...(details && people > 0 && Number.isFinite(people) ? [["Total population", format(people)]] : []),
    ["Ground personnel", format(serving)],
    ...(queued > 0 ? [["In training", format(queued)]] : []),
    ...(finite ? [["Available reserve", format(available)]] : []),
    ...(details ? [
      ["People per division", format(size)],
      ["Division capacity", format(units + coming) + " / " + format(capacity)],
    ] : []),
  ];
  return <div data-no-translate="" data-oh-part="command.manpower" className="oh-service">
    {figures.map(([label, amount]) => <div key={label} className="oh-service-line">
      <span>{t(label)}</span><bdi>{amount}</bdi>
    </div>)}
    {details && !service.reserve && <strong>{t(service.places
      ? "Too few reservists for another division." : "The division limit has been reached.")}</strong>}
  </div>;
}

// The numbers in a coalition belong to its whole side. Never expose a
// foreign roll, its reserve, orders, call-ups or unpublished force levels.
export function WarLosses({ world, war, viewer }) {
  const record = world?.forcesWarLog?.[war?.id];
  if (!war || (!record && !world?.forces)) return null;
  const sides = [war.sideA, war.sideB].map((side, i) => record?.sides?.[i]?.length ? record.sides[i] : side);
  if (!sides.every(side => Array.isArray(side) && side.length)) return null;
  const own = sides[1].some(name => nameKey(name) === nameKey(viewer)) ? 1 : 0;
  return <div data-no-translate="" data-oh-part="command.losses" className="oh-service oh-service-losses">
    <strong>{t("Land casualties")}</strong>
    {[own, 1 - own].map(i => {
      const other = sides[i].length - 1;
      const leader = sides[i].find(name => nameKey(name) === nameKey(viewer)) || sides[i][0];
      return <div key={i} className="oh-service-line" title={sides[i].map(place).join(", ")}>
        <span><bdi>{place(leader)}</bdi>{other > 0 && <> +{other}</>}</span>
        <bdi>{format(record?.lost?.[i] ?? 0)}</bdi>
      </div>;
    })}
    <small>{t("Includes prisoners and missing personnel.")}</small>
  </div>;
}
