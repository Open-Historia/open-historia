/*! Open Historia — diplomacy on the map card and in Country. AGPL-3.0-or-later (see LICENSE). */
import React, { useMemo, useSyncExternalStore } from "react";
import { isSharedMultiplayerSession, sharedGamePeople, subscribeSharedGameRole } from "../../multiplayer/client/sharedGameBridge.js";
import { isSharedGame } from "../../runtime/humanPolities.js";
import { getLibraryState } from "../../runtime/library.js";
import { uiString, translateNow } from "../../runtime/translator.js";
import { useRuntimeState } from "../../runtime/useRuntimeState.js";
import { Sanctions } from "./CountryResources.jsx";
import { PublicDeterrence } from "./NuclearPolicy.jsx";
import { PartnerPosition } from "./WarResponses.jsx";
import { DeclareWar } from "./DeclareWar.jsx";
import { countryActions } from "./countryActions.js";
import { requestDiplomaticChat, useCountryReplyBusy } from "./chat.jsx";
import { useTurnRunning } from "./useTurnRunning.js";
import { useUnseenEventIds } from "./useUnseenEvents.js";

const actionStyle = {
    background: "var(--oh-ui-overlay-card, rgba(255,255,255,.055))",
    border: "1px solid var(--oh-ui-line, rgba(255,255,255,.15))",
    borderRadius: 8, color: "var(--oh-ui-text, #d7e5f0)", cursor: "pointer", font: "inherit",
    fontWeight: 650, padding: ".35rem .7rem", maxWidth: "100%", overflowWrap: "anywhere",
};
const forms = {
    peace: ["country.peaceTalks", "Peace talks"],
    deal: ["country.proposeDeal", "Propose deal"],
    treaty: ["country.proposeTreaty", "Propose a treaty"],
};

export function CountryActions({ country, code = "", onNavigate }) {
    const world = useRuntimeState("world");
    const game = useRuntimeState("game");
    const actor = game?.country;
    const people = useSyncExternalStore(subscribeSharedGameRole, sharedGamePeople, sharedGamePeople);
    const shared = isSharedGame(game) || isSharedMultiplayerSession();
    const unseen = useUnseenEventIds().size > 0;
    const entry = useMemo(() => countryActions({ world, actor, country, people, shared, unseen }),
        [world, actor, country, people, shared, unseen]);
    const busy = useCountryReplyBusy(entry?.target, game, world);
    const running = useTurnRunning(!shared && Boolean(entry));
    if (!entry) return null;
    const { target, form } = entry;
    const open = action => {
        const name = action === "peace" && entry.address ? entry.address : target;
        requestDiplomaticChat({
            targetType: "private", name, code: (name === target && code) || world.polityOverrides?.[name]?.code || "",
            countryAction: { target: name, actor, form: action, campaign: getLibraryState()?.activeGameId, revision: game.playerControl?.revision ?? 0 },
        });
        onNavigate?.();
    };
    return (
        <div data-oh-part="country.actions" className="oh-country-actions" data-no-translate=""
            style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: ".4rem", fontSize: ".74rem", lineHeight: 1.45 }}>
            <button type="button" className="oh-tap" data-oh-part="country.chat" style={actionStyle}
                onClick={() => open("")}>{uiString("Chat")}</button>
            {form && <button type="button" className="oh-tap" data-oh-part={forms[form][0]} style={actionStyle}
                onClick={() => open(form)}>{entry.address
                    ? uiString("Peace talks · {{country}}", { country: translateNow(entry.address) })
                    : uiString(forms[form][1])}</button>}
            {!shared && <Sanctions key={"trade-" + actor + "-" + target} actor={actor} target={target} world={world}
                unseen={unseen} running={running} replying={busy} />}
            {!shared && <PublicDeterrence world={world} country={target} />}
            {!shared && !unseen && <PartnerPosition world={world} actor={actor} target={target} />}
            {entry.declare && <DeclareWar key={target} actor={actor} target={target} world={world} busy={running || busy} />}
        </div>
    );
}
