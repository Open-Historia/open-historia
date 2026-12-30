/*! Shared scenario/game starting-condition controls; persistence remains with the enclosing form. */
import React, { useId } from "react";
import { useCurrencyName } from "./useCurrencyName.js";
import { ECONOMIC_DISPLAY_CURRENCIES } from "../../runtime/economicDisplayCurrency.js";
import { isOfferedCountry } from "../../runtime/newGameWorld.js";
import { formatGameDateReadable } from "../../runtime/gameDates.js";

export function ProjectFundingField({ formState, onChange, styles }) {
  const { fieldLabelStyle, inputStyle } = styles;
  const fundingId = useId();
  return (
    <div>
      <label htmlFor={fundingId} style={fieldLabelStyle}>Projects funding basis</label>
      <select
        id={fundingId}
        style={inputStyle}
        value={formState.projectFundingMode || "gdp-proxy"}
        onChange={(event) => onChange("projectFundingMode", event.target.value)}
      >
        <option value="gdp-proxy">Estimated national GDP allowance</option>
        <option value="nonmonetary">Non-monetary time and effort</option>
      </select>
      <div style={{ color: "rgba(255,255,255,0.45)", fontSize: "0.7rem", lineHeight: 1.4, marginTop: "0.35rem" }}>
        GDP allowance is an estimate, not treasury cash. Non-monetary scenarios advance projects by time and capacity without recording financial payments; no GDP is required.
      </div>
    </div>
  );
}

export default function ScenarioStartingConditions({ formState, onChange, countryOptions, kind, formColumns, styles, includeProjectFunding = kind === "scenario", designer = false, countryPresentation = null }) {
  const { editorCardStyle, editorCardTitleStyle, fieldLabelStyle, inputStyle } = styles;
  const currencyName = useCurrencyName();
  const countryListId = useId();
  const countryInput=(
    <>
      <label htmlFor={countryListId+"-country"} style={fieldLabelStyle}>Player Country</label>
      <input id={countryListId+"-country"} list={countryListId} style={inputStyle} value={formState.country} onChange={(event) => onChange("country", event.target.value)} />
      <datalist id={countryListId}>{countryOptions.map(option=><option key={option.code} value={option.code} label={option.name!==option.code?option.name:undefined}/>)}</datalist>
    </>
  );
  return (
    <div className={designer?["oh-ad-card","oh-ad-start-card"].join(" "):undefined} style={designer?undefined:editorCardStyle}>
      {designer?<header><div><h2>Where play begins</h2><p>Default settings for new campaigns.</p></div></header>:<div style={editorCardTitleStyle}>Where play begins</div>}
      <div className={designer?"oh-ad-start-fields":undefined} style={designer?undefined:{ display: "grid", gap: "0.8rem", gridTemplateColumns: formColumns }}>
        <div>
          {countryPresentation?<>{countryPresentation}<details className="oh-start-manual"><summary>Edit</summary>{countryInput}</details></>:countryInput}
          {!isOfferedCountry(formState.country, countryOptions) && (
            <div style={{ color: "#fde68a", fontSize: "0.72rem", lineHeight: 1.4, marginTop: "0.4rem" }}>
              No country or faction by this name is on this map, so the player would start with nothing. Pick one from the list.
            </div>
          )}
        </div>
        <div>
          <label htmlFor={countryListId+"-date"} style={fieldLabelStyle}>Game Date</label>
          <input
            id={countryListId+"-date"}
            style={inputStyle}
            value={formState.gameDate}
            onChange={(event) => onChange("gameDate", event.target.value)}
            placeholder="YYYY-MM-DD — before AD 1 use a minus: -0218-03-01 is 1 March 218 BC"
            title="Dates are YYYY-MM-DD. A year before AD 1 carries a leading minus and counts backwards with no year zero: -0218-03-01 is 1 March 218 BC, -0001-12-31 the last day of 1 BC."
          />
          {countryPresentation&&<div className="oh-start-date-preview" data-valid={Boolean(formatGameDateReadable(formState.gameDate))} data-no-translate>{formatGameDateReadable(formState.gameDate)||formState.gameDate}</div>}
        </div>
        <div>
          <label htmlFor={countryListId+"-language"} style={fieldLabelStyle}>Language</label>
          <input id={countryListId+"-language"} style={inputStyle} value={formState.language} onChange={(event) => onChange("language", event.target.value)} />
        </div>
        <div>
          <label htmlFor={countryListId+"-currency"} style={fieldLabelStyle}>{kind === "scenario" ? "Default GDP display currency" : "GDP display currency"}</label>
          <select id={countryListId+"-currency"} style={inputStyle} value={formState.economicDisplayCurrency || "USD"} onChange={(event) => onChange("economicDisplayCurrency", event.target.value)}>
            {ECONOMIC_DISPLAY_CURRENCIES.map(({ code, name, symbol }) => (
              <option key={code} value={code}>{currencyName(code, name)} ({code}, {symbol})</option>
            ))}
          </select>
          <div style={{ color: "rgba(255,255,255,0.45)", fontSize: "0.7rem", lineHeight: 1.4, marginTop: "0.35rem" }}>
            You can change the display currency later. Accounts use US dollars and fixed January 2026 exchange rates.
          </div>
        </div>
        {includeProjectFunding && <ProjectFundingField formState={formState} onChange={onChange} styles={styles}/>}
      </div>
    </div>
  );
}
