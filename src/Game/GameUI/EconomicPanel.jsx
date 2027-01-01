/*! Open Historia — construction and investment tabs in Actions. AGPL-3.0-or-later. */
import React, { useEffect, useState, useSyncExternalStore } from "react";
import { getNationFlags } from "../../runtime/assets.js";
import { getActiveEconomicDisplayCurrency, subscribeEconomicDisplayCurrency } from "../../runtime/economicDisplayCurrency.js";
import { uiString as t } from "../../runtime/translator.js";
import { useRuntimeState } from "../../runtime/useRuntimeState.js";
import { useUnseenEventIds } from "./useUnseenEvents.js";
import { CountryProduction } from "./ProductionPanel.jsx";
import { InvestmentDesk } from "./InvestmentDesk.jsx";
import "./economicPanel.css";

export function useEconomicPanel() {
    const world = useRuntimeState("world");
    const game = useRuntimeState("game");
    const country = game?.country;
    const currency = useSyncExternalStore(subscribeEconomicDisplayCurrency, getActiveEconomicDisplayCurrency);
    const unseen = useUnseenEventIds();
    const [flags, setFlags] = useState({});
    useEffect(() => {
        let alive = true;
        const read = () => getNationFlags().then(value => {
            if (alive) setFlags(value ?? {});
        }).catch(() => {});
        read();
        window.addEventListener("oh:flags-updated", read);
        return () => {
            alive = false;
            window.removeEventListener("oh:flags-updated", read);
        };
    }, [country]);
    return { world, game, country, currency, flags, blocked: !country || !world || !!unseen.size };
}

export function EconomicPanel({ tab, request, mapRef }) {
    const props = useEconomicPanel();
    if (props.blocked) return <p className="oh-economic-tab">{t("Waiting")}</p>;
    return <div key={props.country} className="oh-economic-tab oh-government-scroll" data-oh-part={tab === "construction" ? "actions.construction" : "actions.investments"}>
        {tab === "construction"
            ? <CountryProduction {...props} key={request?.sequence} mapRef={mapRef} modeRequest={request} />
            : <InvestmentDesk {...props} embedded />}
    </div>;
}
