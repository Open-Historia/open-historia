/*! Open Historia — the war room on the forces engine: the weather of the days ahead, shown © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// A tile a day of the weather to come where the player's formations stand (forcesWeather.js weatherAhead), then the
// spells, each with what it does to an army, "to time an offensive by": the old room's forecast (warRoomWeather.jsx),
// in the game's own style (warRoomLook.js).

import React from "react";
import { formatGameDateReadable, parseGameDate } from "../../runtime/gameDates.js";
import { GLYPHS, WeatherDoes, WeatherWord, spellsOf } from "./warRoomWeather.jsx";
import { AMBER, BONE, BONE_FAINT, BONE_SOFT, trayStyle } from "./warRoomLook.js";

const dayOf = (date) => parseGameDate(date)?.day ?? "";

//   ahead    forcesWeather.js weatherAhead: { zone, days: [{ d, w }] }
//   where    "picked" (where the formations picked out stand), "fighting" (where those fighting stand), or "army"
export const ForcesWeatherAhead = ({ ahead, where = "army" }) => {
  const spells = spellsOf(ahead?.days);
  if (spells.length === 0) return null;
  const shown = spells.reduce((sum, spell) => sum + spell.days, 0);
  return (
    <div data-oh-war-room-weather="" style={{ ...trayStyle(false), marginTop: "0.3rem", padding: "0.45rem 0.55rem" }}>
      <div style={{ color: BONE_SOFT, fontSize: "0.72rem", lineHeight: 1.4, marginBottom: "0.3rem" }}>
        {where === "picked" && <>Where the formations picked out stand</>}
        {where === "fighting" && <>Where your formations are fighting</>}
        {where === "army" && <>Where most of your army stands</>}
        {ahead.zone && <>: <span data-no-translate>{ahead.zone}</span></>}
      </div>
      <div role="list" aria-label="The weather of the days ahead" style={{ display: "flex", flexWrap: "wrap", gap: "0.2rem" }}>
        {ahead.days.slice(0, shown).map((day) => (
          <div
            key={day.d}
            role="listitem"
            title={formatGameDateReadable(day.d) || day.d}
            style={{ alignItems: "center", background: "rgba(0,0,0,0.3)", border: "1px solid var(--oh-grey-border)", borderRadius: "6px", color: day.w === "clear" ? BONE_SOFT : AMBER, display: "flex", flexDirection: "column", gap: "0.08rem", minWidth: "1.45rem", padding: "0.16rem 0.1rem" }}
          >
            {GLYPHS[day.w]}
            <span style={{ color: BONE_FAINT, fontSize: "0.6rem" }}>{dayOf(day.d)}</span>
          </div>
        ))}
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: "0.18rem", marginTop: "0.35rem" }}>
        {spells.map((spell) => (
          <div key={spell.from} style={{ color: BONE_SOFT, fontSize: "0.72rem", lineHeight: 1.35 }}>
            <span style={{ color: spell.state === "clear" ? BONE : AMBER, fontWeight: 700 }}><WeatherWord state={spell.state} /></span>
            {" · "}
            {spell.days === 1
              ? <>{formatGameDateReadable(spell.from, "D MMMM") || spell.from}</>
              : <>{formatGameDateReadable(spell.from, "D MMMM") || spell.from}{" – "}{formatGameDateReadable(spell.to, "D MMMM") || spell.to}</>}
            {": "}
            <WeatherDoes state={spell.state} />
          </div>
        ))}
      </div>
    </div>
  );
};
