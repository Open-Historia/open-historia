/*! Open Historia — the scenario designer's Try it tab © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The Military page's Try it tab: the scenario's war rehearsed by the real
// forces engine and the trained commander for as many days as the designer
// asks, and a test fight between two of its kinds of troops. Nothing is asked
// of any model and nothing is saved: a pair pretended at war is the
// rehearsal's alone.
//
// It runs in a worker of its own (Editor/warPreviewWorker.js, the War
// workspace's), sent the scenario as it stands in the editor: its saved world
// with what this editor holds unsaved of its wars laid over it (war settings,
// unit types, date, features), and its map and towns, read once (its own
// files, or the default scenario's where it keeps none, as a game of it does:
// server/libraryStore.js). The rehearsal's days are played on the map in the
// Workshop's War workspace, the same rehearsal (Replay on the map).

import React, { useEffect, useMemo, useRef, useState } from "react";
import { uiString } from "../../runtime/translator.js";
import { eraOf } from "../../runtime/unitMotion.js";
import { eraSettingOf } from "../../runtime/warSettings.js";
import { normalizeClimateZones } from "../../runtime/warGeography.js";
import { climateZonesOf } from "../../runtime/worldGeographyDefaults.js";
import { warPreviewContextOf } from "../../Editor/warPreviewDoc.js";
import { useRehearsal, useTestFight, workerChannel } from "../../Editor/useTryIt.js";
import { RehearsalPanel, TestFightPanel } from "../../Editor/TryItPanels.jsx";
import { fightTroopsOf } from "../../Editor/testFightChoices.js";
import "./designerMilitaryConfiguration.css";

const isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const DEFAULT_SCENARIO_ID = "default";
// How long the editor's changes are left to settle before the worker is told them.
const SETTLE_MS = 450;

// A scenario's file as bytes, read by the page (on the website only the page's own fetch reaches the scenario's
// files): its own, else the default scenario's, which a scenario with none of its own is played on. null for neither.
const scenarioFileOf = async (scenarioId, key) => {
  for (const id of [scenarioId, DEFAULT_SCENARIO_ID]) {
    if (!id) continue;
    const response = await fetch(`/api/scenarios/${encodeURIComponent(id)}/assets/${encodeURIComponent(key)}`);
    if (response.status === 404) continue;
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response.arrayBuffer();
  }
  return null;
};

// The scenario as the rehearsal reads it: its saved world with what the editor holds unsaved of its wars over it.
export const tryItWorldOf = (details, form) => {
  const world = isRecord(details?.data?.world) ? details.data.world : {};
  return {
    ...world,
    ...(form?.warSettings !== undefined ? { warSettings: form.warSettings } : {}),
    ...(Array.isArray(form?.unitTypes) ? { unitTypes: form.unitTypes } : {}),
    ...(form?.allowedUnitTypes !== undefined ? { allowedUnitTypes: form.allowedUnitTypes } : {}),
  };
};

const Card = ({ title, children }) => <section className="oh-military-card" style={{ display: "grid", gap: 10 }}><header><h2>{uiString(title)}</h2></header>{children}</section>;

export default function DesignerTryIt({ details, form, onMap = null }) {
  const scenarioId = String(details?.scenario?.id ?? "");
  const world = useMemo(() => tryItWorldOf(details, form), [details, form]);
  const gameDate = String(form?.gameDate || details?.data?.game?.gameDate || details?.data?.game?.startDate || "");
  const features = form?.features ?? details?.scenario?.features ?? null;
  const [worker, setWorker] = useState(null);
  const channel = useMemo(() => (worker ? workerChannel(worker) : null), [worker]);
  const [map, setMap] = useState({ status: "loading", colors: {} });
  const [info, setInfo] = useState(null);
  const askRef = useRef(0);

  // The worker, for as long as the tab is open.
  useEffect(() => {
    if (typeof Worker === "undefined") {
      setMap({ status: "failed", colors: {} });
      return undefined;
    }
    const made = new Worker(new URL("../../Editor/warPreviewWorker.js", import.meta.url), { type: "module", name: "openhistoria-try-it" });
    setWorker(made);
    return () => made.terminate();
  }, []);

  // The map and towns, read once and handed over.
  useEffect(() => {
    if (!channel) return undefined;
    let live = true;
    setMap({ status: "loading", colors: {} });
    Promise.all([
      scenarioFileOf(scenarioId, "regionsGeojson"),
      scenarioFileOf(scenarioId, "citiesGeojson"),
      scenarioFileOf(scenarioId, "colors").then((bytes) => (bytes ? JSON.parse(new TextDecoder().decode(bytes)) : {})).catch(() => ({})),
    ]).then(([regions, cities, colors]) => {
      if (!live) return;
      if (!regions) {
        setMap({ status: "failed", colors: {} });
        return;
      }
      channel.post({ kind: "seed", world, game: { gameDate }, regions, cities, context: warPreviewContextOf(world, { features, gameDate }), colors }, [regions, ...(cities ? [cities] : [])]);
      setMap({ status: "ready", colors: isRecord(colors) ? colors : {} });
    }).catch((error) => {
      if (!live) return;
      console.warn("[try it] the scenario's map could not be read:", error);
      setMap({ status: "failed", colors: {} });
    });
    return () => { live = false; };
    // (The map is read once a scenario; its world is sent again as it changes, below.)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [channel, scenarioId]);

  // The world as it changes, and what a rehearsal of it begins with.
  useEffect(() => {
    if (!channel || map.status !== "ready") return undefined;
    const timer = setTimeout(() => {
      channel.post({ kind: "seed", world, game: { gameDate }, context: warPreviewContextOf(world, { features, gameDate }), colors: map.colors });
      askRef.current += 1;
      channel.post({ kind: "ask", id: askRef.current, layer: "try" });
    }, SETTLE_MS);
    return () => clearTimeout(timer);
  }, [channel, map, world, gameDate, features]);
  useEffect(() => {
    if (!channel) return undefined;
    return channel.listen((message) => {
      if (message?.kind === "answer" && message.layer === "try" && message.id === askRef.current) setInfo(message.value);
      if (message?.kind === "failed" && message.layer === "try") console.warn("[try it] the scenario could not be read:", message.error);
    });
  }, [channel]);

  const rehearsal = useRehearsal(channel);
  const fight = useTestFight(channel);
  const colorOf = (owner) => {
    const rgb = map.colors?.[owner];
    return Array.isArray(rgb) ? `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})` : "rgb(120, 120, 120)";
  };
  const unitTypes = Array.isArray(world.unitTypes) ? world.unitTypes : [];
  const zones = useMemo(() => normalizeClimateZones(climateZonesOf(world)), [world]);
  const era = eraOf(gameDate, eraSettingOf(world));

  return <div className="oh-military-config">
    <div className="oh-war-scroll"><div className="oh-war-page">
      <header className="oh-war-heading"><div><h1>{uiString("Try it")}</h1></div></header>
      <div className="oh-war-dashboard">
        <div className="oh-war-column">
          <Card title="Rehearse">
            {map.status === "loading" && <p className="oh-war-muted" role="status">{uiString("Reading the scenario's map…")}</p>}
            {map.status === "failed" && <p className="oh-war-warning" role="alert">{uiString("The scenario's map could not be read.")}</p>}
            <RehearsalPanel info={info} rehearsal={rehearsal} colorOf={colorOf} busy={map.status !== "ready"} onMap={onMap ? ({ days, pretend }) => onMap({ tryIt: { days, pretend } }) : null} />
          </Card>
        </div>
        <div className="oh-war-column">
          <Card title="Test fight">
            <TestFightPanel troops={fightTroopsOf(unitTypes)} unitTypes={unitTypes} regionTypes={Array.isArray(world.regionTypes) ? world.regionTypes : []} zones={zones} date={gameDate} era={era} fight={fight} />
          </Card>
        </div>
      </div>
    </div></div>
  </div>;
}
