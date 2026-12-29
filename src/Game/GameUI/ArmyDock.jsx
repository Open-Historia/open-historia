/*! Open Historia — field commands and division roster. AGPL-3.0-or-later (see LICENSE). */
import React, { useEffect, useMemo, useRef, useState } from "react";
import { uiString } from "../../runtime/translator.js";
import { troopTypeName } from "../../runtime/forces/troopTypes.js";
import { setWarRoom, useWarRoom } from "../Map/warRoomStore.js";
import { armyFor, nextArmyName, rosterMatches, splitGroup, toggleGroup } from "./armyDockData.js";
import { FieldButton } from "./RailHelp.jsx";
import "./armyDock.css";

const t = key => uiString(key);
const colours = ["#6ad5fd", "#efb96c", "#87d1a2", "#c5a6fd", "#fa9593", "#9ebeff"];
// i18n-ignore: SVG path commands.
const paths = {
  reinforce: "M4 13a8 8 0 1 0 3-7L4 9m0-5v5h5m0 4h6m-3-3v6",
  list: "M8 5h13M8 12h13M8 19h13M3 5h.3M3 12h.3M3 19h.3",
  front: "M3 18l3-7 6 2 6-9 3 2M8 5l2 2M16 17l3 2",
  erase: "M4 14L14 4l6 6-10 10H8l-4-4ZM9 10l6 6M10 20h11",
  line: "M3 6v12M7 12h10M13 8l4 4-4 4M21 5v14",
  start: "M6 4l13 8-13 8Z", stop: "M5 5h14v14H5Z",
  locate: "M12 2v5M12 17v5M2 12h5M17 12h5M20 12a8 8 0 1 1-16 0 8 8 0 1 1 16 0",
  add: "M12 4v16M4 12h16", edit: "M4 16L17 3l4 4L8 20l-5 1ZM14 6l4 4",
  clear: "M5 5l14 14M5 19L19 5", split: "M4 12h4l8-7h4M16 2l4 3-4 3M8 12l8 7h4M16 16l4 3-4 3",
  down: "M5 9l7 7 7-7", up: "M5 15l7-7 7 7",
};
const Icon = ({ name }) => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill={name === "start" || name === "stop" ? "currentColor" : "none"}
    stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={paths[name]} />
  </svg>
);
// i18n-ignore: SVG insignia.
const Rank = ({ loose }) => (
  <svg width="25" height="30" viewBox="0 0 26 30" fill="none" stroke="currentColor" strokeLinejoin="round" strokeWidth="1.65" aria-hidden="true">
    <path d="M2 3h22v15l-11 9-11-9Z" fill="currentColor" fillOpacity=".1" />
    <path d={loose ? "M7 9h12v8H7ZM7 9l12 8M7 17l12-8" : "M6 12l7-4 7 4M6 17l7-4 7 4"} />
  </svg>
);
const Tool = ({ icon, title, caption, advice, ...rest }) => (
  <FieldButton advice={advice || t(title)} aria-label={t(title)} {...rest}>
    <Icon name={icon} />{caption && <span>{caption}</span>}
  </FieldButton>
);
const strengthOf = n => Math.round(Math.max(0, Math.min(100, n || 0)));
const nameOf = army => army?.name || (army?.id ? t("Army") : t("Unassigned"));

export const ArmyDock = ({ hidden, planner, armies, loose, mine, mineById, troopTypes, picked, panelWidth, foot, isMobile,
  locked, act, onSelect, onEdit, onFocus }) => {
  const plan = useWarRoom(s => s.planControls);
  const tool = useWarRoom(s => s.tool);
  const [roster, showRoster] = useState(false);
  const [compact, collapse] = useState(false);
  const [query, search] = useState("");
  const [scope, filter] = useState("all");
  const [over, hover] = useState(null);
  const [assign, setAssign] = useState(false);
  const dragging = useRef(null);
  const changing = useRef(false);
  const resultingArmy = useRef("");
  const selected = useMemo(() => new Set(picked), [picked]);
  const active = armyFor(picked, mineById);
  const byArmy = useMemo(() => new Map(armies.map(a => [a.id, a])), [armies]);
  const groups = loose.count ? [...armies, { ...loose, id: "" }] : armies;
  const items = useMemo(() => roster ? mine.map((unit, i) => {
    const type = (unit.unitType && troopTypeName(troopTypes, unit.unitType)) || t(unit.kind);
    return { unit, type, name: unit.name || type + " " + (i + 1), group: nameOf(byArmy.get(unit.army)) };
  }) : [], [roster, mine, byArmy, troopTypes]);
  const rows = useMemo(() => rosterMatches(items, scope, query), [items, scope, query]);
  const visible = !hidden && !plan?.drawing && (tool === "pan" || tool === "select");
  useEffect(() => {
    if (!visible || !roster) return undefined;
    const escape = e => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      if (assign) setAssign(false);
      else showRoster(false);
    };
    window.addEventListener("keydown", escape, true);
    return () => window.removeEventListener("keydown", escape, true);
  }, [roster, visible, assign]);
  // The write resolves before the room has necessarily received the new
  // roster. Select the resulting army only when its divisions are present.
  useEffect(() => {
    if (!resultingArmy.current || locked) return;
    const group = byArmy.get(resultingArmy.current);
    if (!group) return;
    resultingArmy.current = "";
    onSelect(group.ids, group.id);
  }, [byArmy, locked, onSelect]);
  if (!visible) return null;
  const close = () => { showRoster(false); setAssign(false); };
  const choose = (ids, key = armyFor(ids, mineById)) => {
    if (locked || changing.current) return;
    onSelect(ids, key);
    setAssign(false);
  };
  const change = async (target, units) => {
    if (locked || changing.current || !units.length) return;
    changing.current = true;
    try {
      const result = await act({ op: "army", units,
        ...(target ? { army: target.id } : { name: nextArmyName(armies, t("Army")) }) });
      if (!result) return;
      const id = target?.id || result.army?.id;
      if (id) resultingArmy.current = id;
      filter("all");
      close();
    } finally { changing.current = false; }
  };
  const command = name => { close(); planner.current?.[name]?.(); };
  const count = picked.length;
  const allHere = rows.length > 0 && rows.every(({ unit }) => selected.has(unit.id));
  const newGroup = count ? picked : loose.ids;
  const whole = active && count === byArmy.get(active)?.count;
  const narrow = isMobile && roster;
  const frontHint = t(isMobile ? "Tap a neighbour to cover its border, or drag to draw your own front."
    : "Click a neighbour to cover its border, or right-drag to draw your own front.");
  const launch = plan?.attacking ? "Start offensive" : "Start movement";
  const army = byArmy.get(active);
  return (
    <div data-oh-army-dock="" data-no-translate="" data-phone={isMobile} data-short={narrow}
      className="oh-army-dock" role="region" aria-label={t("Army bar")}
      style={{ "--oh-room-size": isMobile ? "0px" : panelWidth, "--oh-room-foot": (isMobile ? foot : 0) + "px" }}>
      {roster && <section className="oh-army-roster" data-oh-army-list="" aria-label={t("Divisions")}>
        <div className="oh-army-controls">
          <strong>{t("Divisions")} · {count} / {mine.length}</strong>
          {active && <Tool icon="edit" title="Edit army" data-oh-army-edit="" disabled={locked} onClick={() => { close(); onEdit(); }} />}
          <Tool icon="clear" title="Close" onClick={close} />
        </div>
        <div className="oh-army-controls">
          <input type="search" data-oh-army-search="" placeholder={t("Find a division")} aria-label={t("Find a division")}
            value={query} onChange={e => search(e.target.value)} />
          <select aria-label={t("Divisions")} value={scope} onChange={e => filter(e.target.value)} data-oh-army-filter="">
            <option value="all">{t("All divisions")}</option>
            <option value="free">{t("Free divisions")}</option>
            {groups.map(g => <option value={g.id} key={g.id}>{nameOf(g)}</option>)}
          </select>
        </div>
        <div className="oh-army-controls">
          <button type="button" data-oh-army-all="" disabled={locked || !rows.length}
            onClick={() => choose(toggleGroup(picked, rows.map(row => row.unit.id), true))}>
            {t(allHere ? "Clear selection" : "Select all")} · {rows.length}
          </button>
          <Tool icon="split" title="Split in half" caption={t("Split in half")} data-oh-army-split=""
            disabled={locked || count < 2} onClick={() => change(null, splitGroup(picked.map(id => mineById.get(id))))} />
        </div>
        <div className="oh-army-scroll">
          {!rows.length && <small>{t("No matching divisions.")}</small>}
          {rows.map(({ unit, name, type, group }) => (
            <div className="oh-army-unit" key={unit.id}>
              <button type="button" draggable={!locked && !isMobile} disabled={locked} data-oh-division={unit.id}
                aria-pressed={selected.has(unit.id)} onClick={() => choose(toggleGroup(picked, [unit.id], true))}
                onDragStart={e => {
                  dragging.current = selected.has(unit.id) ? picked : [unit.id];
                  e.dataTransfer.effectAllowed = "move";
                  e.dataTransfer.setData("text/plain", name);
                }}
                onDragEnd={() => { dragging.current = null; hover(null); }}>
                <i aria-hidden="true">{selected.has(unit.id) ? "✓" : ""}</i>
                <span><b>{name}</b><small>{group} · {unit.order ? t("Orders") : type}</small></span>
                <small title={t("Strength")}>{strengthOf(unit.strength)}%</small>
              </button>
              <Tool icon="locate" title="Show on map" onClick={() => { close(); onFocus([unit.id]); }} />
            </div>
          ))}
        </div>
        {assign && <div className="oh-army-choices">
          {armies.map(group => <button key={group.id} type="button" data-oh-army-assign={group.id}
            disabled={locked || !count || active === group.id} onClick={() => change(group, picked)}>
            {nameOf(group)} · {group.count}</button>)}
        </div>}
        <div className="oh-army-controls">
          <Tool icon="add" title="New army" caption={t("New army")} disabled={locked || !count || whole}
            onClick={() => change(null, picked)} />
          <button type="button" data-oh-army-transfer="" aria-expanded={assign} disabled={locked || !count || !armies.length}
            onClick={() => setAssign(!assign)}>{t("Assign to army")}</button>
        </div>
        {!isMobile && <small>{t(armies.length ? "Drag divisions onto an army to assign them." : "Select divisions to form an army.")}</small>}
      </section>}
      <div className="oh-army-bar">
        {plan?.countrywide && !narrow && <div className="oh-army-country" data-oh-part="army.campaign" data-no-translate="">
          <Icon name="line" /><strong>{t("Advancing")} · <bdi>{plan.countrywide}</bdi></strong>
          <span>{t("Divisions")} · {plan.total}</span>
          <span>{t("Regions left")} · {plan.remaining}{plan.remaining >= 200 ? "+" : ""}</span>
        </div>}
        <div className="oh-army-controls oh-army-orders">
          <Tool icon="list" title="Divisions" caption={count + " / " + mine.length} aria-expanded={roster} data-oh-army-roster=""
            onClick={() => { if (roster) close(); else { showRoster(true); collapse(false); } }} />
          {count > 0 && <>
            <Tool icon="clear" title="Clear selection" data-oh-army-clear="" onClick={() => choose([])} disabled={locked} />
            {!isMobile && <Tool icon="locate" title="Show on map" onClick={() => onFocus(picked)} />}
          </>}
          {army && <Tool icon="reinforce" title="New divisions join this army and follow its current order." caption={t("Auto-reinforce")}
            data-oh-army-reinforce="" aria-pressed={!!army.reinforce} disabled={locked}
            onClick={() => act({ op: "reinforce", army: army.id, enabled: !army.reinforce })} />}
          {!narrow && <>
            <Tool icon="front" title="Front line" caption={t("Front line")} data-oh-army-front=""
              advice={count ? frontHint + " " + t("Selected divisions will move to the front immediately.") : frontHint}
              onClick={() => command("drawFront")} disabled={locked || !plan} />
            <Tool icon="line" title="Offensive line" caption={t("Offensive line")} data-oh-army-objective=""
              advice={t(plan?.advanceHint || (isMobile ? "Tap an enemy to start an advance across the country. Drag to plan an offensive line."
                : "Click an enemy to start an advance across the country. Right-drag to plan an offensive line."))}
              onClick={() => command("drawObjective")} disabled={!plan?.canObjective} />
            {count > 0 && <Tool icon="erase" title="Clear orders" caption={t("Clear orders")} data-oh-army-release=""
              advice={t("Release: these formations leave the order they are under")} disabled={!plan?.canClear}
              onClick={() => command("clearOrders")} />}
            {plan?.issued
              ? <Tool icon="stop" title="Stop movement" caption={t("Stop movement")} data-oh-army-stop=""
                disabled={!plan.canStop} onClick={() => command("stop")} />
              : <Tool icon="start" title={launch} caption={t(launch)} data-oh-army-start=""
                disabled={!plan?.canStart} onClick={() => command("start")} />}
          </>}
          <Tool icon={compact ? "up" : "down"} title={compact ? "Show armies" : "Hide armies"} onClick={() => { close(); collapse(!compact); }} />
        </div>
        {!compact && !narrow && <div className="oh-army-carousel">
          <div className="oh-army-strip" onWheel={e => {
            if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) e.currentTarget.scrollLeft += e.deltaY;
          }}>
            {groups.map((g, index) => {
              const amount = g.ids.reduce((n, id) => n + Number(selected.has(id)), 0);
              const full = amount === g.count;
              const strength = strengthOf(g.strength);
              const colour = g.id ? colours[index % colours.length] : "#b4becb";
              return (
                <button type="button" data-oh-army-card={g.id} key={g.id} className="oh-army-card oh-tap"
                  style={{ "--oh-army-colour": colour }} aria-pressed={full} disabled={locked}
                  data-over={over === g.id} title={nameOf(g) + " · " + t("Strength") + " " + strength + "%"}
                  onPointerEnter={() => setWarRoom({ pointedArmy: g.id })} onPointerLeave={() => setWarRoom({ pointedArmy: "" })}
                  onClick={e => choose(toggleGroup(picked, g.ids, e.shiftKey))}
                  onDoubleClick={() => onFocus(g.ids)}
                  onDragOver={e => { if (g.id && dragging.current) { e.preventDefault(); hover(g.id); } }}
                  onDragLeave={() => hover(null)}
                  onDrop={e => {
                    e.preventDefault();
                    const ids = dragging.current;
                    dragging.current = null;
                    hover(null);
                    if (ids && g.id && ids.some(id => mineById.get(id)?.army !== g.id)) change(g, ids);
                  }}>
                  <Rank loose={!g.id} />
                  <span><b>{nameOf(g)}</b><small>{g.reinforce && <span title={t("Auto-reinforce")}>↻ </span>}{amount && !full ? amount + "/" : ""}{g.count} · {strength}%</small>
                    <i><span style={{ width: strength + "%" }} /></i></span>
                </button>
              );
            })}
          </div>
          <Tool icon="add" title="New army" caption={t("New army")} data-oh-army-create=""
            disabled={locked || !newGroup.length || whole} onClick={() => change(null, newGroup)} />
        </div>}
      </div>
    </div>
  );
};
