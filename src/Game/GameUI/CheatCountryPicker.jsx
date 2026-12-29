/*! Open Historia — searchable country choices in Cheats, AGPL-3.0-or-later (see LICENSE). */
import React, { useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useBackToClose } from "../../runtime/backToClose.js";
import { bundledFlagUrl } from "../../runtime/countryFlags.js";
import { getStoredLanguage } from "../../runtime/i18n.js";
import { lookupLabel, uiString } from "../../runtime/translator.js";
import { cheatCountryRows, findCheatCountries } from "./cheatCountrySearch.js";
import "./cheatCountryPicker.css";

const subscribeLanguage = notify => {
  window.addEventListener("oh:ui-language-changed", notify);
  return () => window.removeEventListener("oh:ui-language-changed", notify);
};

const Flag = ({ row }) => {
  const [failed, setFailed] = useState(null);
  return (
    <span className="oh-cheat-country-flag" aria-hidden="true">
      {row.flagUrl && failed !== row.flagUrl
        ? <img src={bundledFlagUrl(row.flagUrl)} alt="" loading="lazy" onError={() => setFailed(row.flagUrl)} />
        : <span>⚑</span>}
    </span>
  );
};

export default function CheatCountryPicker({
  polities, value, onChange, placeholder = "Pick a country…", disabled = false, clearable = true,
}) {
  const language = useSyncExternalStore(subscribeLanguage, getStoredLanguage, getStoredLanguage);
  const rows = useMemo(() => cheatCountryRows(polities, lookupLabel, language), [polities, language]);
  const selected = rows.find(row => row.code === value);
  const [query, setQuery] = useState(null);
  const [cursor, setCursor] = useState(null);
  const open = query !== null && !disabled;
  const matches = useMemo(() => open ? findCheatCountries(rows, query) : [], [open, query, rows]);
  const index = Math.max(0, matches.findIndex(row => row.code === cursor));
  const active = matches[index];
  const id = useId();
  const input = useRef(null);
  const list = useRef(null);

  const close = () => setQuery(null);
  const clearText = open && query ? uiString("Clear") : uiString("Clear selection");
  useBackToClose(open, close);
  const show = () => {
    if (open || disabled) return;
    setCursor(value);
    setQuery("");
  };
  const pick = code => {
    close();
    if (code !== value) onChange(code);
  };
  useLayoutEffect(() => {
    if (!open) {
      if (document.activeElement === input.current) input.current.select();
      return;
    }
    const option = list.current?.children[index];
    if (option) option.scrollIntoView({ block: "nearest" });
  }, [open, index, active?.code]);

  const onKeyDown = event => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === "Escape" && open) {
      event.preventDefault();
      event.stopPropagation();
      close();
    } else if (event.key === "Enter") {
      event.preventDefault();
      event.stopPropagation();
      if (!open) show();
      else if (active) pick(active.code);
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      event.stopPropagation();
      if (!open) show();
      else if (matches.length) {
        const next = index + (event.key === "ArrowDown" ? 1 : -1);
        setCursor(matches[(next + matches.length) % matches.length].code);
      }
    }
  };

  return (
    <div className="oh-cheat-country" data-no-translate="">
      <div className="oh-cheat-country-field">
        {!open && selected ? <Flag row={selected} /> : (
          <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
            <circle cx="8.5" cy="8.5" r="6" /><path d="m13 13 5 5" />
          </svg>
        )}
        <input ref={input} data-oh-part="cheats.countryPick" type="search" role="combobox"
          aria-label={uiString(placeholder)} aria-expanded={open} aria-autocomplete="list"
          aria-controls={open ? id : undefined} aria-activedescendant={active ? id + "-" + index : undefined}
          autoComplete="off" autoCorrect="off" spellCheck={false} disabled={disabled}
          value={open ? query : selected?.label ?? ""} placeholder={uiString(open ? "Search countries" : placeholder)}
          onFocus={show} onClick={show} onBlur={close} onKeyDown={onKeyDown}
          onChange={event => { setCursor(null); setQuery(event.target.value); }} />
        {(open && query) || (clearable && value) ? (
          <button type="button" className="oh-cheat-country-clear" disabled={disabled}
            aria-label={clearText} title={clearText}
            onMouseDown={event => event.preventDefault()} onClick={() => {
              if (!open || !query) return pick("");
              setQuery("");
              setCursor(value);
              input.current?.focus();
            }}>×</button>
        ) : <span className="oh-cheat-country-arrow" aria-hidden="true">{open ? "▴" : "▾"}</span>}
      </div>
      {open && (
        <>
          <div ref={list} id={id} role="listbox" data-oh-part="cheats.countryList" aria-label={uiString(placeholder)}
            className="oh-cheat-country-list" onMouseDown={event => event.preventDefault()}>
            {matches.map((row, i) => (
              <div role="option" key={row.code} id={id + "-" + i} aria-selected={row.code === value}
                data-oh-part="cheats.countryOption" data-country-code={row.code}
                data-active={index === i || undefined} onClick={() => pick(row.code)}>
                <Flag row={row} />
                <span dir="auto">{row.label}{row.duplicate && <small> · {row.code}</small>}</span>
                {row.code === value && <span aria-hidden="true">✓</span>}
              </div>
            ))}
          </div>
          {!matches.length && <div role="status" data-oh-part="cheats.countryEmpty" className="oh-cheat-country-empty">{uiString("No matching countries.")}</div>}
        </>
      )}
    </div>
  );
}
