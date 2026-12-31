/*! Open Historia — portions (per-scenario era city layer) © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
import React, { useEffect, useState } from "react";
import { Source, Layer, useMap } from "react-map-gl/maplibre";
import {
    PMTILES_PROTOCOL_URLS,
    JSON_URLS,
    jsonReadSucceeded,
    readJson,
} from "../../runtime/assets.js";
import { ensurePmtilesProtocol } from "./mapLibreSetup.js";
import { capitalExpr, cityPopulationExpr, populationFilter, populationLabelFilter } from "./cityLayerExpressions.js";
import { useWorldState } from "./useWorldState.js";
import { withPopulationsForYear } from "../../runtime/cityPopulation.js";
import { gameDateYear } from "../../runtime/gameDates.js";
import { publishCustomCityIndex } from "../../runtime/placeSearch.js";
import { DEFAULT_LANGUAGE, getStoredLanguage } from "../../runtime/i18n.js";
import { lookupLabel } from "../../runtime/translator.js";
import { addLocalCitySpellings } from "../../runtime/regionLabels.js";
import { useRegionLanguage } from "../../runtime/useRegionLanguage.js";
import {
    EMPTY_CITY_FEATURE_COLLECTION,
    addCityNameTranslations,
    cityFeatureName,
    cityLabelExpression,
    customCityFeatureCount,
    normalizeCustomCityFeatureCollection,
    resolveCityLayerSource,
} from "../../runtime/cityFeatures.js";

ensurePmtilesProtocol();

// Custom (scenario-authored) cities are a curated era set, not the 70k-strong
// modern database, and their historical populations are far below modern
// thresholds (Paris in 1200 held ~50k). Visibility is driven by the authored
// prominence tier instead: 4 = capital, 3 = major city, 2 = city, 1 = town.
const customTierFilter = [
    "any",
    ["==", ["get", "_ohCapital"], true],
    [">=", ["coalesce", ["get", "_ohTier"], ["get", "tier"], 0], 4],
    ["all",
        [">=", ["coalesce", ["get", "_ohTier"], ["get", "tier"], 0], 3],
        [">=", ["zoom"], 4.7],
    ],
    ["all",
        [">=", ["coalesce", ["get", "_ohTier"], ["get", "tier"], 0], 2],
        [">=", ["zoom"], 5.8],
    ],
    [">=", ["zoom"], 7.0],
];

const customLabelFilter = [
    "any",
    ["==", ["get", "_ohCapital"], true],
    [">=", ["coalesce", ["get", "_ohTier"], ["get", "tier"], 0], 4],
    ["all",
        [">=", ["coalesce", ["get", "_ohTier"], ["get", "tier"], 0], 3],
        [">=", ["zoom"], 5.0],
    ],
    ["all",
        [">=", ["coalesce", ["get", "_ohTier"], ["get", "tier"], 0], 2],
        [">=", ["zoom"], 6.5],
    ],
    [">=", ["zoom"], 8.0],
];

const customSortKey = (pop, capital) => [
    "-",
    ["+",
        ["*", ["coalesce", ["get", "_ohTier"], ["get", "tier"], 0], 1000000000],
        ["*", ["case", capital, 1, 0], 5000000000],
        ["coalesce", pop, 0],
    ],
];

// Which cities are capitals: the map's own, and any a country's figures now
// name its capital (cityLayerExpressions.js capitalExpr, from the world state).
const isStockCapital = ["==", ["get", "capital"], "primary"];
// The stock cities populationLabelFilter can ever label: the capitals, and the
// rest above its lowest threshold.
const stockLabelledCities = ["any", isStockCapital, [">", ["get", "population"], 250000]];
const AUTHORED_CAPITAL = ["==", ["get", "_ohCapital"], true];
const customTier = ["coalesce", ["get", "_ohTier"], ["get", "tier"], 0];

const stockCircleSortKey = (pop, capital) => [
    "+",
    ["case", capital, 5000000000, 0],
    ["coalesce", pop, 0],
];

const customCircleSortKey = (pop, capital) => [
    "+",
    ["*", customTier, 1000000000],
    ["*", ["case", capital, 1, 0], 5000000000],
    ["coalesce", pop, 0],
];

// Stock/custom city labels come from the immutable PMTiles/geojson "city" property.
// AI renames (world.cityRenames) and the language pack's names are applied as
// client-side match overrides (cityLabelExpression) without touching the tiles.
const StockCities = ({ label, pop, capital }) => (
    <Source id="cities-source" type="vector" url={PMTILES_PROTOCOL_URLS.cities}>
    <Layer
    id="cities-shapes"
    type="circle"
    source-layer="cities"
    beforeId="country-curved-labels"
    minzoom={3.4}
    filter={["all", populationFilter(pop, capital), ["!", capital]]}
    layout={{
        "circle-sort-key": stockCircleSortKey(pop, capital),
    }}
    paint={{
        "circle-radius": [
            "interpolate", ["linear"], ["zoom"],
            3.4, [
                "case",
                [">=", pop, 2500000], 3.3,
                [">=", pop, 1000000], 2.7,
                1.65,
            ],
            10, [
                "case",
                [">=", pop, 2500000], 4.7,
                [">=", pop, 1000000], 3.9,
                2.6,
            ],
        ],
        "circle-color": [
            "case",
            [">=", pop, 2500000], "rgba(248, 247, 241, 0.98)",
            [">=", pop, 1000000], "rgba(224, 230, 234, 0.94)",
            "rgba(194, 204, 212, 0.78)",
        ],
        "circle-stroke-color": "rgba(7, 10, 14, 0.96)",
        "circle-stroke-width": 1.15,
        "circle-opacity": [
            "case",
            [">=", pop, 2500000], 0.98,
            [">=", pop, 1000000], 0.90,
            0.72,
        ],
        "circle-blur": 0.02,
    }}
    />

    <Layer
    id="cities-capitals"
    type="symbol"
    source-layer="cities"
    beforeId="country-curved-labels"
    minzoom={3.4}
    filter={capital}
    layout={{
        "text-field": "★",
        "text-font": ["Open Sans Semibold", "Arial Unicode MS Bold"],
        "text-size": [
            "interpolate", ["linear"], ["zoom"],
            3.4, 13.5,
            10, 16.5,
        ],
        "text-allow-overlap": true,
        "text-ignore-placement": true,
        "text-padding": 0,
    }}
    paint={{
        "text-color": "rgba(228, 185, 61, 0.99)",
        "text-halo-color": "rgba(6, 9, 13, 0.96)",
        "text-halo-width": 1.35,
        "text-halo-blur": 0.22,
    }}
    />

    <Layer
    id="cities-labels"
    type="symbol"
    source-layer="cities"
    beforeId="country-curved-labels"
    minzoom={3.7}
    filter={populationLabelFilter(pop, capital)}
    layout={{
        "symbol-sort-key": ["-", pop],
        "text-field": label,
        "text-font": ["Open Sans Semibold", "Arial Unicode MS Bold"],
        "text-padding": 4,
        "text-radial-offset": 1.0,
        "text-size": [
            "interpolate", ["linear"], ["zoom"],
            3.7, [
                "case",
                capital, 11.6,
                [">=", pop, 2500000], 10.2,
                [">=", pop, 1000000], 9.4,
                8.2,
            ],
            10, [
                "case",
                capital, 13.4,
                [">=", pop, 2500000], 11.8,
                [">=", pop, 1000000], 10.8,
                10.0,
            ],
        ],
        "text-variable-anchor": ["top", "bottom", "left", "right"],
        "text-letter-spacing": 0.015,
        "text-optional": true,
    }}
    paint={{
        "text-color": "rgba(247,246,240,0.96)",
        "text-halo-color": "rgba(8,12,18,0.90)",
        "text-halo-width": ["case", capital, 1.5, 1.1],
        "text-halo-blur": 0.45,
        "text-opacity": [
            "case",
            capital, 1,
            [">=", pop, 2500000], 0.96,
            [">=", pop, 1000000], 0.88,
            0.74,
        ],
    }}
    />
    </Source>
);

// Same visual language as the stock layers (ranked city circles + haloed labels), but
// fed from the scenario's cities.geojson and gated by the authored tier.
const CustomCities = ({ data, label, pop, capital }) => (
    <Source id="cities-source" type="geojson" data={data}>
    <Layer
    id="cities-shapes"
    type="circle"
    beforeId="country-curved-labels"
    minzoom={2.65}
    filter={["all", customTierFilter, ["!", capital]]}
    layout={{
        "circle-sort-key": customCircleSortKey(pop, capital),
    }}
    paint={{
        "circle-radius": [
            "interpolate", ["linear"], ["zoom"],
            3, [
                "case",
                [">=", customTier, 4], 4.2,
                [">=", customTier, 3], 3.1,
                [">=", customTier, 2], 2.1,
                1.45,
            ],
            10, [
                "case",
                [">=", customTier, 4], 5.4,
                [">=", customTier, 3], 4.3,
                [">=", customTier, 2], 3.0,
                2.2,
            ],
        ],
        "circle-color": [
            "case",
            [">=", customTier, 4], "rgba(250, 249, 244, 0.99)",
            [">=", customTier, 3], "rgba(232, 236, 238, 0.96)",
            [">=", customTier, 2], "rgba(204, 214, 221, 0.84)",
            "rgba(186, 198, 207, 0.66)",
        ],
        "circle-stroke-color": "rgba(7, 10, 14, 0.96)",
        "circle-stroke-width": [
            "case",
            [">=", customTier, 3], 1.3,
            1.0,
        ],
        "circle-opacity": [
            "case",
            [">=", customTier, 4], 0.98,
            [">=", customTier, 3], 0.94,
            [">=", customTier, 2], 0.80,
            0.62,
        ],
        "circle-blur": 0.02,
    }}
    />

    <Layer
    id="cities-capitals"
    type="symbol"
    beforeId="country-curved-labels"
    minzoom={2.65}
    filter={capital}
    layout={{
        "text-field": "★",
        "text-font": ["Open Sans Semibold", "Arial Unicode MS Bold"],
        "text-size": [
            "interpolate", ["linear"], ["zoom"],
            3, 13.8,
            10, 16.8,
        ],
        "text-allow-overlap": true,
        "text-ignore-placement": true,
        "text-padding": 0,
    }}
    paint={{
        "text-color": "rgba(228, 185, 61, 0.99)",
        "text-halo-color": "rgba(6, 9, 13, 0.96)",
        "text-halo-width": 1.4,
        "text-halo-blur": 0.22,
    }}
    />

    <Layer
    id="cities-labels"
    type="symbol"
    beforeId="country-curved-labels"
    minzoom={3.0}
    filter={["any", capital, customLabelFilter]}
    layout={{
        "symbol-sort-key": customSortKey(pop, capital),
        "text-field": label,
        "text-font": ["Open Sans Semibold", "Arial Unicode MS Bold"],
        "text-padding": 4,
        "text-radial-offset": 1.0,
        "text-size": [
            "interpolate", ["linear"], ["zoom"],
            3, [
                "case",
                capital, 12.0,
                ["match", customTier, 4, 11.1, 3, 10.0, 2, 8.9, 8.0],
            ],
            10, [
                "case",
                capital, 13.4,
                [">=", customTier, 4], 12.2,
                [">=", customTier, 3], 11.4,
                [">=", customTier, 2], 10.3,
                9.5,
            ],
        ],
        "text-variable-anchor": ["top", "bottom", "left", "right"],
        "text-letter-spacing": 0.015,
        "text-optional": true,
    }}
    paint={{
        "text-color": "rgba(250,249,244,0.99)",
        "text-halo-color": "rgba(7,10,14,0.94)",
        "text-halo-width": ["case", capital, 1.6, 1.2],
        "text-halo-blur": 0.32,
        "text-opacity": [
            "case",
            capital, 1,
            [">=", customTier, 4], 0.98,
            [">=", customTier, 3], 0.92,
            [">=", customTier, 2], 0.78,
            0.62,
        ],
    }}
    />
    </Source>
);

// The game's year, kept current, for the cities whose population the scenario
// gives by year (runtime/cityPopulation.js). The map redraws them once a year.
const useGameYear = () => {
    const [year, setYear] = useState(null);
    useEffect(() => {
        let cancelled = false;
        const adopt = (game) => {
            if (!cancelled && game && typeof game === "object") setYear(gameDateYear(game.gameDate || game.startDate || ""));
        };
        const read = () => readJson(JSON_URLS.game, { defaultValue: null }).then(adopt).catch(() => {});
        read();
        const onGameUpdated = (event) => adopt(event?.detail?.game);
        window.addEventListener("oh:game-updated", onGameUpdated);
        window.addEventListener("oh:active-game-changed", read);
        return () => {
            cancelled = true;
            window.removeEventListener("oh:game-updated", onGameUpdated);
            window.removeEventListener("oh:active-game-changed", read);
        };
    }, []);
    return year;
};

// City names in the player's language, from the language pack. The lookup never
// queues a name for the AI: every player of a language needs the same few
// thousand names, so they ship in the packs (scripts/i18n/build-catalog.mjs).
// Rebuilt when translations land.
const useCityNameTranslations = (source, customData, fictionalWorld) => {
    const language = useRegionLanguage();
    const { current: mapRef } = useMap();
    const [labelEpoch, setLabelEpoch] = useState(0);
    const [stockTranslations, setStockTranslations] = useState(null);
    useEffect(() => {
        const bump = () => setLabelEpoch((value) => value + 1);
        window.addEventListener("i18n:updated", bump);
        return () => window.removeEventListener("i18n:updated", bump);
    }, []);

    const customTranslations = React.useMemo(() => {
        if (source !== "custom") return null;
        const translations = new Map();
        const points = customData?.features ?? [];
        const names = points.map((feature) => cityFeatureName(feature?.properties));
        addCityNameTranslations(translations, names, lookupLabel);
        if (!fictionalWorld) addLocalCitySpellings(translations, points, names, language);
        return translations;
        // labelEpoch rebuilds the names once translations land.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [customData, labelEpoch, source, fictionalWorld, language]);

    // The stock names are in the tiles, so they are read as the tiles load.
    useEffect(() => {
        const map = mapRef?.getMap ? mapRef.getMap() : mapRef;
        if (source !== "stock" || !map?.on || getStoredLanguage() === DEFAULT_LANGUAGE) {
            setStockTranslations(null);
            return undefined;
        }
        const translations = new Map();
        const seen = new Set();
        let debounceTimer = 0;
        const collect = () => {
            if (!map.style || !map.getSource?.("cities-source")) return;
            const names = [];
            const features = map.querySourceFeatures("cities-source", { sourceLayer: "cities", filter: stockLabelledCities });
            for (const feature of features) {
                const name = cityFeatureName(feature.properties);
                if (!name || seen.has(name)) continue;
                seen.add(name);
                names.push(name);
            }
            if (addCityNameTranslations(translations, names, lookupLabel)) setStockTranslations(new Map(translations));
        };
        const debouncedCollect = () => {
            if (debounceTimer) clearTimeout(debounceTimer);
            debounceTimer = setTimeout(collect, 150);
        };
        const onSourceData = (event) => {
            if (event?.sourceId === "cities-source" && event.isSourceLoaded) debouncedCollect();
        };
        map.on("sourcedata", onSourceData);
        collect();
        return () => {
            if (debounceTimer) clearTimeout(debounceTimer);
            map.off("sourcedata", onSourceData);
        };
    }, [mapRef, source, labelEpoch]);

    return source === "custom" ? customTranslations : stockTranslations;
};

const Cities = () => {
    // world.customCities marks scenarios whose maps carry their own era-accurate
    // city set (presets, editor maps). Consumed from the shared world-state hook,
    // which follows world writes, rather than a read of its own.
    const { customCities: customFlag, cityRenames, cityPopulations, capitalNames, retiredCapitalNames, fictionalWorld } = useWorldState();
    const [customData, setCustomData] = useState(null);
    // Whether the asset arrived, not whether it held any cities.
    const [customRead, setCustomRead] = useState(false);
    const [cityEditorEpoch, setCityEditorEpoch] = useState(0);
    const citiesGeojsonUrl = JSON_URLS.citiesGeojson;
    const pop = React.useMemo(() => cityPopulationExpr(cityPopulations, cityRenames), [cityPopulations, cityRenames]);
    // A city a country has made its capital is starred as the map's own are.
    const stockCapital = React.useMemo(() => capitalExpr(capitalNames ? capitalNames.split("\n") : [], cityRenames, isStockCapital, retiredCapitalNames ? retiredCapitalNames.split("\n") : []), [capitalNames, cityRenames, retiredCapitalNames]);
    const customCapital = React.useMemo(() => capitalExpr(capitalNames ? capitalNames.split("\n") : [], cityRenames, ["any", AUTHORED_CAPITAL, isStockCapital], retiredCapitalNames ? retiredCapitalNames.split("\n") : []), [capitalNames, cityRenames, retiredCapitalNames]);
    // Each city's population for the year, where the scenario gives it by year;
    // a population the AI set (cityPopulations, in `pop`) still wins.
    const gameYear = useGameYear();
    const datedData = React.useMemo(() => withPopulationsForYear(customData, gameYear), [customData, gameYear]);
    useEffect(() => {
        if (datedData && datedData !== customData && customCityFeatureCount(datedData) > 0) publishCustomCityIndex(datedData);
    }, [datedData, customData]);

    // Cheats 2.0 can authoritatively edit the scenario city asset while the game is
    // already open. Listen for that narrow editor signal rather than polling a ~MB
    // GeoJSON document or forcing a page reload. Normal scenario switches still use
    // the runtime token / customCities dependencies below.
    useEffect(() => {
        const refresh = () => setCityEditorEpoch((value) => value + 1);
        window.addEventListener("oh:cities-updated", refresh);
        return () => window.removeEventListener("oh:cities-updated", refresh);
    }, []);

    // The city set itself is static per scenario except for explicit editor writes.
    // Those writes bump cityEditorEpoch so the map refetches the canonical asset.
    useEffect(() => {
        let cancelled = false;
        if (!customFlag) {
            setCustomData(null);
            setCustomRead(false);
            publishCustomCityIndex(null);
            return undefined;
        }

        setCustomData(null);
        setCustomRead(false);
        readJson(citiesGeojsonUrl, { defaultValue: EMPTY_CITY_FEATURE_COLLECTION, force: true })
            .then((data) => {
                if (cancelled) return;
                const normalized = normalizeCustomCityFeatureCollection(data);
                const count = customCityFeatureCount(normalized);
                // The empty default is served on failure too, so counting can't tell.
                const read = jsonReadSucceeded(citiesGeojsonUrl);
                setCustomData(normalized);
                // Names for the place search; stock cities are OSM's already.
                publishCustomCityIndex(count > 0 ? normalized : null);
                setCustomRead(read);

                if (import.meta.env?.DEV) {
                    console.info(`[cities] custom city asset loaded: ${count} point features`);
                }
                if (!read) {
                    console.warn(
                        "[cities] world.customCities=true but cities.geojson could not be read; " +
                        "using stock cities as a temporary fallback.",
                    );
                }
            })
            .catch((error) => {
                if (cancelled) return;
                console.warn("[cities] failed to load scenario cities.geojson; using stock fallback.", error);
                setCustomData(EMPTY_CITY_FEATURE_COLLECTION);
                publishCustomCityIndex(null);
                setCustomRead(false);
            });

        return () => {
            cancelled = true;
        };
    }, [customFlag, citiesGeojsonUrl, cityEditorEpoch]);

    const source = resolveCityLayerSource({
        customCities: customFlag,
        collection: customData,
        readSucceeded: customRead,
    });
    const translations = useCityNameTranslations(source, customData, fictionalWorld);
    const label = React.useMemo(() => cityLabelExpression(cityRenames, translations), [cityRenames, translations]);
    if (source === "loading") return null;
    if (source === "custom") return <CustomCities data={datedData} label={label} pop={pop} capital={customCapital} />;
    return <StockCities label={label} pop={pop} capital={stockCapital} />;
};

export default Cities;
