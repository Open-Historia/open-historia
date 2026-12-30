/*! Open Historia — joint orders across the three services. AGPL-3.0-or-later (see LICENSE). */
import React, { useMemo, useRef, useState } from "react";
import { isSharedMultiplayerSession } from "../../multiplayer/client/sharedGameBridge.js";
import { commandDesk } from "../../runtime/forces/chief.js";
import { getLibraryState } from "../../runtime/library.js";
import { nameKey } from "../../runtime/forces/parties.js";
import { polityDisplayName } from "../../runtime/polityNames.js";
import { lookupLabel, uiString } from "../../runtime/translator.js";
import { reviewCommand, sendCommand, staffChannel } from "./chiefOrders.js";
import { ChiefConversation } from "./ChiefConversation.jsx";
import { ForcesCommand } from "./forcesCommand.jsx";
import { ALARM, AMBER, BONE, BONE_SOFT, keyStyle, linkStyle, trayStyle } from "./warRoomLook.js";

const text = key => uiString(key);
const selects = { background: "var(--oh-hud-bg-strong, #232327)", border: "1px solid var(--oh-grey-border)",
  borderRadius: "6px", color: BONE, font: "inherit", padding: "0.3rem", width: "100%", minWidth: 0 };
const row = { display: "grid", gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1.5fr)", gap: "0.4rem", alignItems: "center" };
const actions = { display: "flex", flexWrap: "wrap", alignItems: "center", gap: "0.5rem" };
const branches = { land: "Army", sea: "Fleets", air: "Air force" };
const labels = {
  stay: "Hold position", release: "Cancel order", hunt: "Hunt transports", bombard: "Bombard",
  strike: "Strike", ships: "Strike shipping", supply: "Cut supply",
  auto: "Staff choice", off: "Off", hold: "Hold", dig: "Dig in", advance: "Advance",
  patrol: "Patrol", escort: "Escort", attack: "Seek battle", blockade: "Blockade", port: "Put into port",
  support: "Air support", interdict: "Interdict", scout: "Scout the area", grounded: "Keep aircraft grounded",
};
const word = (branch, kind) => text(branch === "air" && kind === "hunt" ? "Hunt submarines" :
  branch === "air" && kind === "patrol" ? "Hold the sky" : labels[kind]);

const describe = ({ branch, kind, count }) => text(branches[branch]) + " · " + word(branch, kind) + (count ? " × " + count : "");

const JointDesk = ({ game, world, ground, view, navies, aircraft, picked = [], locked, onFocus, domain }) => {
  const era = view?.era ?? 2;
  const [replace, setReplace] = useState(false);
  const input = useMemo(() => ({ game, world, ground, era, navies, aircraft, replace }), [game, world, ground, era, navies, aircraft, replace]);
  const desk = useMemo(() => commandDesk(input), [input]);
  const [area, setArea] = useState(() => desk.areas.find(item => item.enemy && item.lines)?.country ?? "");
  const [scope, setScope] = useState(picked.length ? "picked" : "all");
  const [orders, setOrders] = useState({ land: "auto", sea: "auto", air: "auto" });
  const [review, setReview] = useState(null);
  const [approved, setApproved] = useState([]);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const reviewedUnits = useRef("");
  const target = desk.areas.find(item => item.country === area);
  const war = target && desk.relations.enemiesOf(desk.player).includes(nameKey(area));
  const end = [...(replace ? ["release"] : []), "off"];
  const options = {
    land: ["auto", ...(target?.lines ? ["hold", ...(target.enemy ? ["advance"] : [])] : []), "stay", "dig", ...end],
    sea: ["auto", "patrol", "escort", ...(target?.enemy ? ["attack", "hunt", "bombard"] : []), ...(war ? ["blockade"] : []), "port", ...end],
    air: ["auto", "patrol", "scout", ...(target?.enemy ? ["support", "interdict", "strike", "supply", "ships", "hunt"] : []), "grounded", ...end],
  };
  const enabled = ["land", ...(navies ? ["sea"] : []), ...(aircraft ? ["air"] : [])];
  const soldiers = scope === "picked" ? picked : scope === "all" ? null : desk.land.filter(unit => unit.army === scope).map(unit => unit.id);
  const available = { land: soldiers ? desk.land.filter(unit => soldiers.includes(unit.id)).length : desk.land.length,
    sea: desk.sea.length, air: desk.air.length };
  const possible = enabled.some(branch => available[branch] > 0 && orders[branch] !== "off");
  const clear = () => { setReview(null); setNotice(""); };
  const prepare = () => {
    clear();
    try {
      const proposed = reviewCommand(input, { area, ...orders, picked: soldiers });
      if (!proposed.length) { setNotice("empty"); return; }
      reviewedUnits.current = JSON.stringify(soldiers);
      setReview(proposed);
      setApproved(proposed.map(entry => entry.key));
    } catch { setNotice("stale"); }
  };
  const confirm = async () => {
    if (sending.current || locked || !approved.length) return;
    if (reviewedUnits.current !== JSON.stringify(soldiers)) { setReview(null); setNotice("stale"); return; }
    sending.current = true;
    setBusy(true);
    try {
      await sendCommand(review, approved);
      setReview(null);
      setNotice("done");
    } catch (error) {
      setReview(null);
      setNotice(error?.message === "busy" ? "busy" : "stale");
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };
  const messages = { busy: "A turn is running.", stale: "The front has changed. Check the plan again.",
    empty: "No available units can carry out these orders.", done: "Orders issued" };
  const unavailable = locked || busy || !possible || (!!area && !target) || enabled.some(b => !options[b].includes(orders[b]));
  return (
    <div style={{ display: "grid", gap: "0.48rem", marginTop: "0.45rem", fontSize: "0.75rem" }}>
      <ChiefConversation {...{ input, desk, picked, locked: locked || busy, onFocus, describe, replace }}
        setReplace={value => {
          clear(); setReplace(value);
          if (!value) setOrders(Object.fromEntries(Object.entries(orders).map(([k, v]) => [k, v === "release" ? "off" : v])));
        }} />
      <details>
      <summary style={{ color: BONE_SOFT, cursor: "pointer", padding: ".35rem 0" }} data-oh-chief-manual="">{text("Manual")}</summary>
      <div style={{ display: "grid", gap: ".45rem" }}>
      {!replace && <div style={{ color: BONE_SOFT, lineHeight: 1.4 }}>{text("Only available units receive orders. Existing orders stay in place.")}</div>}
      <label style={row}>
        {text("Front")}
        <select data-no-translate="" style={selects} data-oh-command-area="" value={area} disabled={busy} onChange={event => {
          clear(); setArea(event.target.value); setOrders({ land: "auto", sea: "auto", air: "auto" });
        }}>
          <option value="">{text("Home territory")}</option>
          {!!area && !target && <option value={area} disabled>{text(messages.stale)}</option>}
          {desk.areas.map(item => {
            const name = polityDisplayName(item.country);
            return <option key={item.country} value={item.country}>{lookupLabel(name) || name}</option>;
          })}
        </select>
      </label>
      {(picked.length > 0 || scope !== "all" || desk.armies.length > 0) && <label style={row}>
        {text("Armies")}
        <select data-no-translate="" style={selects} disabled={busy} value={scope} onChange={event => { clear(); setScope(event.target.value); }}>
          <option value="all">{text("All")}</option>
          {(picked.length > 0 || scope === "picked") && <option value="picked">{text("Selected")} · {picked.length}</option>}
          {desk.armies.map(army => <option key={army.id} value={army.id}>{army.name || army.general}</option>)}
        </select>
      </label>}
      {enabled.map(branch => <label key={branch} style={row}>
        <span>{text(branches[branch])} · {available[branch]}</span>
        <select data-no-translate="" data-oh-command-branch={branch} style={selects} disabled={busy || !available[branch]} value={orders[branch]}
          onChange={event => { clear(); setOrders({ ...orders, [branch]: event.target.value }); }}>
          {options[branch].map(kind => <option key={kind} value={kind}>{word(branch, kind)}</option>)}
        </select>
      </label>)}
      {!review && <div style={actions}>
        <button type="button" className="oh-tap" data-oh-command-review="" disabled={unavailable}
          style={keyStyle(false, unavailable)} onClick={prepare}>{text("Review orders")}</button>
        {!possible && !notice && <span style={{ color: BONE_SOFT }}>{text(messages.empty)}</span>}
      </div>}
      {review && <>
        {review.map(({ key, kind, branch, count, places, held, place }) => <div key={key} style={actions} data-oh-command-row={key}>
          <label style={{ flex: 1, display: "flex", alignItems: "center", gap: "0.3rem", cursor: "pointer" }}>
            <input type="checkbox" checked={approved.includes(key)} disabled={busy} style={{ accentColor: AMBER }}
              onChange={event => setApproved(event.target.checked ? [...approved, key] : approved.filter(item => item !== key))} />
            <span>{text(branches[branch])} · {word(branch, kind)} × {count}
              {held > 0 && <> · {text("Hold")} × {held}</>}
              {place && <span data-no-translate=""> · {lookupLabel(place) || place}</span>}
            </span>
          </label>
          {onFocus && <button type="button" className="oh-tap" style={linkStyle} onClick={() => onFocus(places)}>{text("Show on map")}</button>}
        </div>)}
        {enabled.filter(b => orders[b] !== "off" && !review.some(entry => entry.branch === b)).map(b =>
          <span key={b} style={{ color: BONE_SOFT }}>{text(branches[b])} · {text(messages.empty)}</span>)}
        <div style={actions}>
          <button type="button" className="oh-tap" data-oh-command-confirm="" disabled={busy || locked || !approved.length}
            style={keyStyle(true, busy || locked || !approved.length)} onClick={confirm}>{text("Issue orders")}</button>
          <button type="button" className="oh-tap" style={linkStyle} onClick={clear} disabled={busy}>{text("Cancel")}</button>
        </div>
      </>}
      {notice && <div role="status" style={{ color: notice === "done" ? BONE : ALARM }}>{text(messages[notice])}</div>}
      </div>
      </details>
      {domain !== "land" && <ForcesCommand game={game} navies={navies} air={aircraft} />}
    </div>
  );
};

export const ChiefOfStaff = props => {
  const [ownOpen, setOwnOpen] = useState(false);
  const open = props.open ?? ownOpen, setOpen = props.setOpen ?? setOwnOpen;
  if (!props.ground || !props.world?.forces || !props.game?.country || props.game.humanCountries?.length || isSharedMultiplayerSession()) return null;
  return (
    <div style={{ ...trayStyle(open), marginBottom: "0.5rem", padding: "0.4rem 0.65rem" }}>
      <button type="button" className="oh-tap" style={{ ...linkStyle, display: "flex", width: "100%", justifyContent: "space-between",
        color: open ? AMBER : BONE, alignItems: "center", minHeight: "1.75rem", fontWeight: 700, fontSize: "0.82rem" }}
        data-oh-chief-of-staff="" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span>{text("Chief of staff")}</span><span aria-hidden="true">{open ? "−" : "+"}</span>
      </button>
      {open && <JointDesk key={staffChannel(getLibraryState()?.activeGameId, props.game)} {...props} />}
    </div>
  );
};
