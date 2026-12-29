/*! Open Historia — continuous campaign time controls, AGPL-3.0-or-later (see LICENSE). */
import React, { useEffect } from "react";
import { createPortal } from "react-dom";
import { useWarRoom } from "../Map/warRoomStore.js";
import { DAY_MS } from "../../runtime/continuousClock.js";
import { getStoredLanguage } from "../../runtime/i18n.js";
import { uiString } from "../../runtime/translator.js";
import { campaignClock, useCampaignClock } from "./campaignClock.js";
import { ClockNews } from "./ClockNews.jsx";
import "./continuousTime.css";

const speeds = [1, 2, 3, 4];
const pace = speed => {
    const value = DAY_MS[speed] / 1000;
    let seconds;
    try {
        seconds = value.toLocaleString(getStoredLanguage());
    } catch {
        seconds = String(value);
    }
    return uiString("1 day ≈ {{seconds}} s", { seconds });
};
const twoDigits = value => String(value).padStart(2, "0");

const ClockIcon = () => (
    <svg aria-hidden="true" width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
        <circle cx="10" cy="10" r="8" />
        <path d="M10 5v5l3 2" />
    </svg>
);

// A pointer click must not leave the speed button eating the next Space.
// Keyboard users can still activate the focused button with Space or Enter.
const press = action => event => {
    if (event.detail > 0) event.currentTarget.blur();
    action();
};

export const EnableClock = ({ disabled }) => {
    const { available } = useCampaignClock({ coarse: true });
    if (!available) return null;
    return (
        <button type="button" className="oh-clock-entry" data-oh-part="clock.enable" disabled={disabled}
            onClick={press(() => campaignClock.enable())}>
            <ClockIcon />
            <span>Continuous time</span>
            <svg aria-hidden="true" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round">
                <path d="m6 3 5 5-5 5" />
            </svg>
        </button>
    );
};

// Only the two clock readouts subscribe to minutes. Neither the timeline nor
// the map should render for each tick of the clock.
const ClockFace = ({ clock }) => {
    const { hour, minute, waiting } = clock;
    const time = twoDigits(hour) + ":" + twoDigits(minute);
    return (
        <span className="oh-clock-face" data-oh-part="clock.time" dir="ltr" data-no-translate>
            <svg width="17" height="17" viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2.6">
                <circle cx="10" cy="10" r="8" opacity=".24" />
                <circle cx="10" cy="10" r="8" pathLength="1440" strokeDasharray={(hour * 60 + minute) + " 1440"} transform="rotate(-90 10 10)" />
                {waiting && <path d="M6 10h.2M10 10h.2M14 10h.2" strokeLinecap="round" strokeWidth="2" />}
            </svg>
            <time dateTime={time}>{time}</time>
        </span>
    );
};

const RunButton = ({ clock, blocked, compact }) => {
    const { running, reason, available } = clock;
    const label = running ? uiString("Pause") : uiString("Resume");
    return (
        <button type="button" className="oh-clock-run" data-oh-part="clock.toggle"
            aria-label={label} aria-keyshortcuts="Space" title={reason ? uiString(reason) : label}
            disabled={!running && (blocked || !available || clock.committing)} onClick={press(() => campaignClock.toggle())}>
            <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="currentColor">
                {running ? <>
                    <rect x="3" y="2" width="3.5" height="12" rx=".7" />
                    <rect x="9.5" y="2" width="3.5" height="12" rx=".7" />
                </> : <path d="M3 1.8v12.4L14 8z" />}
            </svg>
            {!compact && label}
        </button>
    );
};

const Speeds = ({ speed }) => (
    <div role="group" className="oh-clock-speeds" aria-label={uiString("Speed")} dir="ltr">
        {speeds.map(value => (
            <button type="button" key={value} data-oh-part="clock.speed" data-speed={value}
                aria-pressed={value === speed} title={pace(value)}
                onClick={press(() => campaignClock.setSpeed(value))}>{value}×</button>
        ))}
    </div>
);

export const ClockHud = ({ blocked }) => {
    const clock = useCampaignClock();
    const { available, running } = clock;
    const mount = useWarRoom(state => state.clockMount);
    useEffect(() => {
        if (!running && (blocked || !available)) return undefined;
        const onSpace = event => {
            if (event.code !== "Space" && event.key !== " ") return;
            if (event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.shiftKey || event.metaKey) return;
            if (event.target?.isContentEditable || event.target?.closest?.(
                'input,textarea,select,button,a[href],form,summary,[role="button"],[role="textbox"],[role="combobox"],[role="slider"],[role="menu"],[role="dialog"]'
            ) || document.querySelector('dialog[open],[aria-modal="true"]:not([hidden])')) return;
            event.preventDefault();
            if (!event.repeat) campaignClock.toggle();
        };
        window.addEventListener("keydown", onSpace);
        return () => window.removeEventListener("keydown", onSpace);
    }, [available, blocked, running]);

    const controls = (
        <div className="oh-clock oh-clock-hud" data-oh-part="hud.clock" data-no-translate
            data-running={running} aria-label={uiString("Continuous time")} role="group">
            <ClockFace clock={clock} />
            <RunButton clock={clock} blocked={blocked} compact />
            <Speeds speed={clock.speed} />
            <ClockNews />
        </div>
    );
    return mount ? createPortal(controls, mount) : controls;
};

export const ClockPanel = ({ blocked, date }) => {
    const clock = useCampaignClock();
    const { speed, committing, reason, running } = clock;
    return (
        <div className="oh-clock oh-clock-panel" data-oh-part="timeSkip.clock" data-running={running} data-no-translate>
            <div className="oh-clock-row">
                <span>{date}</span>
                <ClockFace clock={clock} />
            </div>
            <div className="oh-clock-row">
                <span>{uiString("Speed")}</span>
                <strong>{pace(speed)}</strong>
            </div>
            <Speeds speed={speed} />
            <RunButton clock={clock} blocked={blocked} />
            {reason && <div role="status" className="oh-clock-reason">{uiString(reason)}</div>}
            <small className="oh-clock-shortcut">{uiString("Press Space to pause or resume.")}</small>
            <div className="oh-clock-help">
                <div>{uiString("The clock starts paused when you load a game.")}</div>
                <div>{uiString("Use a time skip to resolve queued actions. The clock leaves them in the queue.")}</div>
            </div>
            <button type="button" data-oh-part="clock.disable" disabled={committing} onClick={press(() => campaignClock.disable())}>
                {uiString("Switch to time skips")}
            </button>
        </div>
    );
};
