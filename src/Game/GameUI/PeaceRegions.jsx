/*! Open Historia — choosing provinces to exchange under a treaty. AGPL-3.0-or-later. */
import React, { useId, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { peaceImpacts } from "../AI/warAndPeace.js";
import { cessionMap } from "../AI/cessionMap.js";
import { getPrimedScenarioRegionCatalog } from "../../runtime/assets.js";
import { useRegionLanguage } from "../../runtime/useRegionLanguage.js";
import { lookupLabel, uiString as t } from "../../runtime/translator.js";
import { regionChoices, regionField } from "./peaceRegions.js";
import { claimant } from "./conferenceTerms.js";

export const watchCatalog = change => {
  window.addEventListener("oh:region-catalog-primed", change);
  window.addEventListener("oh:active-game-changed", change);
  return () => {
    window.removeEventListener("oh:region-catalog-primed", change);
    window.removeEventListener("oh:active-game-changed", change);
  };
};

export function useRegionFields(world, war, viewer, enemy, draft, original, victory) {
  const regions = useSyncExternalStore(watchCatalog, getPrimedScenarioRegionCatalog, () => null);
  const language = useRegionLanguage();
  const ground = draft.ground;
  const sets = useMemo(() => {
    if (!world || !war || !regions?.length || !viewer || !enemy) return null;
    const available = cessionMap(world, regions, [viewer, enemy], peaceImpacts(world, war, ground));
    const set = name => {
      const current = available(name);
      const choices = victory && name === enemy
        ? { ...current, entries: current.entries.filter(r => claimant(victory, r.id)) } : current;
      return regionChoices(choices, world.regionRenames, lookupLabel, language);
    };
    return { ours: set(viewer), theirs: set(enemy) };
  }, [world, war, regions, viewer, enemy, language, ground, victory]);
  if (!sets || draft.pause || draft.country === "annex" || (draft.country === "keep" && original?.annexed)) return null;
  const old = country => (original?.cessions ?? []).filter(entry => entry.to === country).map(entry => entry.region);
  const theirs = regionField(sets.theirs, draft.theirs, old(viewer));
  const ours = regionField(sets.ours, draft.ours, old(enemy));
  return { theirs, ours, choices: sets.theirs, ownChoices: sets.ours, invalid: theirs.invalid || ours.invalid };
}

export function PeaceRegions({ label, selection, blocked, update, style }) {
  const listId = useId();
  const input = useRef(null);
  const [open, setOpen] = useState(false);
  const [cursor, setCursor] = useState(-1);
  const { query, picked, selected, matches } = selection;
  const expanded = open && !blocked;
  const current = matches[cursor];
  const edit = changes => {
    update({ picked, query, ...changes });
    setCursor(-1);
  };
  const choose = row => {
    if (blocked || !row) return;
    edit({ picked: [...picked, row.ref], query: "" });
    input.current?.focus({ preventScroll: true });
    setOpen(false);
  };
  const keyDown = e => {
    if (blocked || e.nativeEvent.isComposing) return;
    if (e.key === "Escape" && open) setOpen(false);
    else if (e.key === "Enter" && open) choose(current ?? (matches.length === 1 ? matches[0] : null));
    else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      const position = e.key === "ArrowDown" ? Math.min(cursor + 1, matches.length - 1) : Math.max(cursor - 1, 0);
      setOpen(true);
      setCursor(position);
      document.getElementById(listId + "-" + position)?.scrollIntoView({ block: "nearest" });
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };
  return <div data-no-translate="" className="oh-cession">
    {selected.length > 0 && <div className="oh-cession-picks">
      {selected.map((row, i) => <button key={i} type="button" disabled={blocked}
        aria-label={t("Remove") + " · " + row.text} title={t("Remove")} data-missing={row.missing}
        onClick={() => edit({ picked: picked.filter((_, n) => n !== i) })}>
        <bdi>{row.text}</bdi><span aria-hidden="true">×</span>
      </button>)}
    </div>}
    <input ref={input} style={style} data-oh-part="diplomacy.peaceField" type="text" role="combobox"
      aria-label={label} placeholder={label} autoComplete="off" disabled={blocked} value={query} dir="auto"
      aria-expanded={expanded} aria-autocomplete="list" aria-controls={expanded ? listId : undefined}
      aria-activedescendant={expanded && current ? listId + "-" + cursor : undefined}
      onFocus={() => setOpen(true)} onClick={() => setOpen(true)}
      onBlur={() => { setOpen(false); setCursor(-1); }}
      onChange={e => { edit({ query: e.target.value }); setOpen(true); }} onKeyDown={keyDown} />
    {expanded && <div className="oh-cession-list" role="listbox" id={listId} aria-label={label}
      onMouseDown={e => e.preventDefault()}>
      {!matches.length && <span role="presentation">{t("No matches")}</span>}
      {matches.map((row, n) => <div key={row.id} id={listId + "-" + n} role="option"
        aria-selected={cursor === n} onClick={() => choose(row)}><bdi>{row.text}</bdi></div>)}
    </div>}
  </div>;
}
