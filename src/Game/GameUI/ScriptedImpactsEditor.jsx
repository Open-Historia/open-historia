/*! Open Historia — a scripted event's impacts, written as rows instead of prose © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
import { matchesCountrySearch } from "../../runtime/countrySearch.js";
import ColorPicker from "../../runtime/ColorPicker.jsx";
import React, {useEffect,useState} from "react";
import { downloadScenarioJsonAsset } from "../../runtime/library.js";
import { capitalCityOptions } from "../../runtime/capitalSeats.js";
import {
  SCRIPTED_FORCE_AIMS,
  SCRIPTED_FORCE_POSTURES,
  SCRIPTED_IMPACT_TYPES,
  scriptedFormationsFor,
  scriptedImpactProblems,
  scriptedImpactType,
  isNativeScriptedImpact,
} from "../../../server/scriptedImpacts.js";
import { regionNameList, scriptedEventPartyOptions, scriptedEventPickerLabel, scriptedEventPickerValue } from "./scriptedEventAuthoring.js";

const array = (value) => (Array.isArray(value) ? value : []);
const optionStyle = { backgroundColor: "#1a1b1f", color: "#f8fafc" };

const TYPE_LABELS = {
  transfer: "Regions change hands",
  independence: "A new country gains regions",
  control: "Regions are occupied",
  contest: "Regions become contested",
  clear_contest: "Fighting over regions ends",
  claim: "A country claims regions",
  drop_claim: "A country drops its claim",
  clear_country_claims: "Remove all claims on a country's territory",
  annex: "A country is annexed",
  dissolve: "A country is dissolved",
  create: "A new country is founded",
  rename: "A country is renamed",
  leader: "New leader or government",
  appoint_officeholder: "Appoint officeholder",
  vacate_office: "Vacate office",
  set_party_seats: "Set party seats",
  set_party_support: "Set party support",
  dissolve_party: "Dissolve party",
  raise: "A country raises troops",
  send: "A country sends troops",
  posture: "A country changes how it fights",
  withdraw: "A country pulls its troops out",
  lose: "A country loses troops",
  relocate_capital: "Change a polity capital",
  start_war: "Start a war",
  install_puppet: "Make a polity subordinate",
};

// The war's rows: what their choices are called.
const TROOP_TYPES = new Set(["raise", "send", "posture", "withdraw", "lose"]);
const CHOICE_LABELS = {
  aim: { hold: "Hold it", attack: "Attack the enemy there", take: "Take it" },
  posture: { defend: "Defend", attack: "Attack", "all-out": "Go all out" },
};
const CHOICES = { aim: SCRIPTED_FORCE_AIMS, posture: SCRIPTED_FORCE_POSTURES };
// The formations a send may go in (the war engine's, runtime/forces/formationNames.js), those the row's aim allows.
const FORMATION_LABELS = {
  border: "Border line",
  screen: "Screen",
  depth: "Defence in depth",
  hedgehog: "Hedgehog",
  coastal: "Coastal defence",
  mountain: "Mountain hold",
  reserve: "Reserve",
  line: "Line abreast",
  wedge: "Wedge",
  "echelon-left": "Echelon left",
  "echelon-right": "Echelon right",
  column: "Column",
  blitzkrieg: "Blitzkrieg",
  pincer: "Pincer",
  encirclement: "Encirclement",
  feint: "Feint and main thrust",
};

const fieldLabel = (type, field) => {
  if (field === "allToOne") return "one place to send all its troops to, or a number for each";
  if (TROOP_TYPES.has(type)) {
    if (field === "count") return "How many (a number, or all)";
    if (field === "aim") return "There they";
    if (field === "formation") return "In formation";
    if (field === "posture") return "It fights to";
    if (field === "unitType") return "Of unit type";
    if (field === "regions") {
      if (type === "send") return "Where to (each place gets that many)";
      if (type === "withdraw") return "Out of";
      if (type === "raise") return "Formed up near (optional)";
      return "Near (optional)";
    }
  }
  if (field === "regions") return "Regions";
  if (field === "from") return "From (optional)";
  if (field === "color") return "Colour";
  if (field === "actor") return type === "start_war" ? "Declaring country" : "Attacker";
  if (field === "opponent") return "Opposing country";
  if (field === "cityId") return "New capital";
  if (field === "warTitle") return "War name (optional)";
  if (field === "overlord") return "Overlord";
  if (field === "kind") return "Relationship";
  if (field === "loyalty") return "Loyalty (0-100)";
  if (field === "secrecy") return "Visibility";
  if (field === "leader") return "New leader";
  if (field === "office") return "Office";
  if (field === "partyId") return "Party";
  if (field === "seats") return "Legislative seats";
  if (field === "percent") return "Popular support (%)";
  if (field === "government") return "New government";
  if (field === "to") {
    if (type === "control") return "Occupier";
    if (type === "annex") return "Annexed by";
    if (type === "dissolve") return "Its land goes to";
    return "New owner";
  }
  if (field === "claimant") {
    if (type === "clear_contest") return "Only this side (optional)";
    if (type === "clear_country_claims") return "Only this claimant (optional)";
    return "Claimant";
  }
  if (field === "polity") return type === "install_puppet" ? "Subordinate country" : "Country";
  if (field === "name") return type === "rename" ? "New name" : "New country's name";
  return field;
};

const PolityInput = ({ ariaLabel, listId, options, styles, value, onChange }) => (
  <input
    aria-label={ariaLabel}
    list={listId}
    placeholder="Search country"
    style={{ ...styles.inputStyle, boxSizing: "border-box", minWidth: 0, width: "100%" }}
    value={scriptedEventPickerLabel(value, options)}
    onChange={(event) => onChange(scriptedEventPickerValue(event.target.value, options))}
  />
);

const CapitalCityInput = ({ value, cityName, options, loading, failed, styles, onChange }) => {
  const [query, setQuery] = useState("");
  const matches = options.filter((c) => matchesCountrySearch(query, c.name, c.code)).slice(0, 80);
  const selected = options.find((c) => c.id === value);
  const shown = selected && !matches.some((c) => c.id === selected.id) ? [selected, ...matches] : matches;
  return (
    <div style={{ display: "grid", gap: 4 }}>
      <input
        aria-label="Search map cities"
        placeholder="Search map cities"
        style={styles.inputStyle}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      <select
        aria-label="New capital"
        style={{ ...styles.inputStyle, width: "100%" }}
        value={value || ""}
        disabled={loading || failed}
        onChange={(e) => {
          const c = options.find((city) => city.id === e.target.value);
          onChange({ cityId: c?.id || "", cityName: c?.name || "" });
        }}
      >
        <option value="">{loading ? "Loading cities..." : failed ? "Scenario city layer required" : "Choose a city"}</option>
        {value && !selected && <option value={value}>{cityName || value} (unresolved)</option>}
        {shown.map((city) => (
          <option key={city.id} value={city.id} style={optionStyle}>
            {city.name} ({city.coordinates.map((n) => n.toFixed(2)).join(", ")})
          </option>
        ))}
      </select>
      <span style={{ fontSize: "0.62rem", color: "var(--oh-grey-muted, rgba(255,255,255,0.55))" }}>
        Uses the scenario map&apos;s city identity. Duplicate original names are not selectable.
      </span>
    </div>
  );
};

//   unitTypeOptions   the names of the scenario's own troop types (runtime/forces/troopTypes.js), which a raise may be of
const ScriptedImpactsEditor = ({ idPrefix, rows: rowsInput, polityOptions = [], unitTypeOptions = [], world = {}, citySource = {}, styles, onChange, onPickRegions }) => {
  const rows = array(rowsInput);
  const needsCities = rows.some((row) => row.type === "relocate_capital");
  const { scenarioId = "", renames } = citySource;
  const [cities, setCities] = useState({ options: [], loading: false, failed: false });
  useEffect(() => {
    if (!needsCities) return undefined;
    let cancelled = false;
    (async () => {
      setCities({ options: [], loading: true, failed: false });
      try {
        // Only the scenario-owned city layer is an authoritative runtime city
        // catalog. The global town seed includes cities not on this map.
        const data = scenarioId ? await downloadScenarioJsonAsset(scenarioId, "citiesGeojson") : null;
        if (!data) throw new Error("City map unavailable");
        if (!cancelled) setCities({ options: capitalCityOptions(data, renames), loading: false, failed: false });
      } catch {
        if (!cancelled) setCities({ options: [], loading: false, failed: true });
      }
    })();
    return () => { cancelled = true; };
  }, [needsCities, scenarioId, renames]);
  const problems = scriptedImpactProblems(rows);
  const listId = `${idPrefix}-impact-polities`;
  const patchRow = (index, patch) => onChange(rows.map((row, at) => (at === index ? { ...row, ...patch } : row)));
  const setType = (index, type) => {
    const definition = scriptedImpactType(type);
    if (!definition) return;
    const current = rows[index] || {};
    const next = { type };
    for (const field of definition.fields) {
      if (field === "regions") next.regions = array(current.regions);
      else if (current[field] !== undefined) next[field] = current[field];
    }
    if (type === "install_puppet") {
      next.kind ||= "client";
      next.loyalty ||= "50";
      next.secrecy ||= "open";
    }
    onChange(rows.map((row, at) => (at === index ? next : row)));
  };
  const buttonStyle = { ...styles.actionButtonStyle, minHeight: "2rem", padding: "0 0.65rem" };

  return (
    <div style={{ display: "grid", gap: "0.42rem", marginTop: "0.45rem", minWidth: 0 }}>
      <datalist id={listId}>
        {polityOptions.map((option) => <option key={option.id} label={option.id} value={option.label} />)}
      </datalist>
      {rows.map((row, index) => {
        const definition = scriptedImpactType(row?.type) || SCRIPTED_IMPACT_TYPES[0];
        const { missing, repeated } = problems[index] || { missing: [], repeated: [] };
        const needed = missing.map((field) => fieldLabel(definition.type, field)).join(", ");
        return (
          <div key={`${idPrefix}-impact-${index}`} data-scripted-impact-row="true" style={{ background: "rgba(0,0,0,0.14)", border: "1px solid rgba(255,255,255,0.055)", borderRadius: "9px", minWidth: 0, padding: "0.48rem" }}>
            <div style={{ alignItems: "flex-end", display: "flex", flexWrap: "wrap", gap: "0.38rem", minWidth: 0 }}>
              <select aria-label="Impact type" style={{ ...styles.inputStyle, boxSizing: "border-box", colorScheme: "dark", cursor: "pointer", flex: "1.2 1 13rem", minWidth: 0 }} value={definition.type} onChange={(event) => setType(index, event.target.value)}>
                {SCRIPTED_IMPACT_TYPES.map((entry) => <option key={entry.type} style={optionStyle} value={entry.type}>{TYPE_LABELS[entry.type]}</option>)}
              </select>
              {definition.fields.map((field) => {
                const label = fieldLabel(definition.type, field);
                if (field === "regions") {
                  const regions = array(row.regions);
                  return (
                    <div key={field} style={{ flex: "2 1 16rem", minWidth: 0 }}>
                      <label style={styles.fieldLabelStyle}>{label}</label>
                      <div style={{ alignItems: "center", display: "flex", gap: "0.38rem", minWidth: 0 }}>
                        <button type="button" className="oh-tap-row" style={{ ...buttonStyle, flex: "0 0 auto" }} onClick={() => onPickRegions(index)}>
                          {regions.length ? `Pick on map (${regions.length})` : "Pick on map"}
                        </button>
                        <span data-no-translate title={regionNameList(regions)} style={{ color: "rgba(255,255,255,0.62)", fontSize: "0.7rem", minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          {regionNameList(regions)}
                        </span>
                      </div>
                    </div>
                  );
                }
                if (field === "color") {
                  return (
                    <div key={field} style={{ flex: "0 0 4.5rem" }}>
                      <label style={styles.fieldLabelStyle}>{label}</label>
                      <ColorPicker aria-label={label} style={{ ...styles.inputStyle, boxSizing: "border-box", cursor: "pointer", padding: "0.1rem", width: "100%" }} value={row.color || "#808080"} onChange={nextColor => patchRow(index, { color: nextColor })} />
                    </div>
                  );
                }
                if(field==="cityId")return (
                  <div key={field} style={{flex:"2 1 16rem",minWidth:0}}>
                    <label style={styles.fieldLabelStyle}>{label}</label>
                    <CapitalCityInput value={row.cityId} cityName={row.cityName} {...cities} styles={styles} onChange={patch=>patchRow(index,patch)}/>
                  </div>
                );
                if (field === "partyId") {
                  const parties = scriptedEventPartyOptions(world, row.polity);
                  return (
                    <div key={field} style={{flex:"2 1 12rem",minWidth:0}}>
                      <label style={styles.fieldLabelStyle}>{label}</label>
                      <select aria-label={label} style={{...styles.inputStyle,width:"100%"}} value={row.partyId || ""} onChange={event=>patchRow(index,{partyId:event.target.value})}>
                        <option value="">{parties.length ? "Choose a party" : "No known parties in this country"}</option>
                        {row.partyId && !parties.some(p=>p.id===row.partyId) && <option value={row.partyId}>{row.partyId} (unresolved)</option>}
                        {parties.map(p=><option key={p.id} value={p.id} style={optionStyle}>{p.label} ({p.id})</option>)}
                      </select>
                    </div>
                  );
                }
                if (field === "formation") {
                  const kinds = scriptedFormationsFor(row.aim);
                  return (
                    <div key={field} style={{ flex: "1 1 10rem", minWidth: 0 }}>
                      <label style={styles.fieldLabelStyle}>{label}</label>
                      <select aria-label={label} style={{ ...styles.inputStyle, boxSizing: "border-box", colorScheme: "dark", cursor: "pointer", minWidth: 0, width: "100%" }} value={kinds.includes(row.formation) ? row.formation : ""} onChange={(event) => patchRow(index, { formation: event.target.value })}>
                        <option style={optionStyle} value="">As the place calls for</option>
                        {kinds.map((kind) => <option key={kind} style={optionStyle} value={kind}>{FORMATION_LABELS[kind]}</option>)}
                      </select>
                    </div>
                  );
                }
                // A raise of one of the scenario's own troop types, by its name; none where it has none (and the row
                // names none: one it names that the scenario no longer has is shown, to be put right).
                if (field === "unitType") {
                  const named = row.unitType || "";
                  const known = unitTypeOptions.some((name) => name.toLowerCase() === named.toLowerCase());
                  if (unitTypeOptions.length === 0 && !named) return null;
                  return (
                    <div key={field} style={{ flex: "1 1 10rem", minWidth: 0 }}>
                      <label style={styles.fieldLabelStyle}>{label}</label>
                      <select aria-label={label} style={{ ...styles.inputStyle, boxSizing: "border-box", colorScheme: "dark", cursor: "pointer", minWidth: 0, width: "100%" }} value={named} onChange={(event) => patchRow(index, { unitType: event.target.value })}>
                        <option style={optionStyle} value="">As its army is raised</option>
                        {named && !known ? <option style={optionStyle} value={named} data-no-translate>{named}</option> : null}
                        {unitTypeOptions.map((name) => <option key={name} style={optionStyle} value={name} data-no-translate>{name}</option>)}
                      </select>
                    </div>
                  );
                }
                if (CHOICES[field]) {
                  return (
                    <div key={field} style={{ flex: "1 1 10rem", minWidth: 0 }}>
                      <label style={styles.fieldLabelStyle}>{label}</label>
                      <select aria-label={label} style={{ ...styles.inputStyle, boxSizing: "border-box", colorScheme: "dark", cursor: "pointer", minWidth: 0, width: "100%" }} value={row[field] || ""} onChange={(event) => patchRow(index, field === "aim" && !scriptedFormationsFor(event.target.value).includes(row.formation) ? { aim: event.target.value, formation: "" } : { [field]: event.target.value })}>
                        {field === "posture" && !row[field] ? <option style={optionStyle} value="">Choose</option> : null}
                        {CHOICES[field].map((choice) => <option key={choice} style={optionStyle} value={choice}>{CHOICE_LABELS[field][choice]}</option>)}
                      </select>
                    </div>
                  );
                }
                if (field === "office" || field === "kind" || field === "secrecy") {
                  const values = field === "office"
                    ? [["headOfState","Head of state"],["headOfGovernment","Head of government"]]
                    : field === "kind"
                    ? [["client","Client state"],["protectorate","Protectorate"],["satellite","Puppet state"]]
                    : [["open","Public"],["covert","Covert"]];
                  return (
                    <div key={field} style={{ flex: "1 1 10rem", minWidth: 0 }}>
                      <label style={styles.fieldLabelStyle}>{label}</label>
                      <select aria-label={label} style={{...styles.inputStyle,width:"100%"}} value={row[field] || ""} onChange={event=>patchRow(index,{[field]:event.target.value})}>
                        <option value="">Select impact value</option>
                        {values.map(([value,name])=><option key={value} value={value} style={optionStyle}>{name}</option>)}
                      </select>
                    </div>
                  );
                }
                const polityField = ["to", "from", "actor", "claimant", "polity", "overlord", "opponent"].includes(field);
                return (
                  <div key={field} style={{ flex: "1 1 10rem", minWidth: 0 }}>
                    <label style={styles.fieldLabelStyle}>{label}</label>
                    {polityField ? (
                      <PolityInput ariaLabel={label} listId={listId} options={polityOptions} styles={styles} value={row[field] || ""} onChange={(value) => patchRow(index, { [field]: value, ...(field === "polity" && definition.fields.includes("partyId") && value !== row.polity ? {partyId:""} : {}) })} />
                    ) : (
                      <input aria-label={label} inputMode={field === "seats" ? "numeric" : field === "percent" ? "decimal" : undefined} maxLength={definition.type === "appoint_officeholder" && field === "leader" ? 160 : undefined} style={{ ...styles.inputStyle, boxSizing: "border-box", minWidth: 0, width: "100%" }} value={row[field] || ""} onChange={(event) => patchRow(index, { [field]: event.target.value })} />
                    )}
                  </div>
                );
              })}
              <button type="button" className="oh-tap-row" style={{ ...buttonStyle, color: "#fecaca", flex: "0 0 auto" }} onClick={() => onChange(rows.filter((_, at) => at !== index))}>
                Remove
              </button>
            </div>
            {missing.length > 0 && (
              <div style={{ color: "#fbbf24", fontSize: "0.62rem", lineHeight: 1.35, marginTop: "0.25rem" }}>
                {isNativeScriptedImpact(definition.type)
                  ? <>Required or invalid: {needed}. An incomplete native outcome blocks the scripted event's turn.</>
                  : <>Still needed: {needed}. This impact is left out until it is complete.</>}
              </div>
            )}
            {definition.type === "relocate_capital" && (
              <div style={{ color: "var(--oh-grey-muted, rgba(255,255,255,0.62))", fontSize: "0.67rem", marginTop: "0.25rem" }}>
                Moves the canonical capital and its map marker, not territory. The city must be held by the selected country when the event fires.
              </div>
            )}
            {definition.type === "start_war" && (
              <div style={{ color: "var(--oh-grey-muted, rgba(255,255,255,0.62))", fontSize: "0.67rem", marginTop: "0.25rem" }}>
                Creates an actual war between these two countries. No allies or territory changes are added by this impact. Use player-control conditions to protect player choices.
              </div>
            )}
            {definition.type === "install_puppet" && (
              <div style={{ color: "var(--oh-grey-muted, rgba(255,255,255,0.62))", fontSize: "0.67rem", marginTop: "0.25rem" }}>
                Creates a native subordination arrangement. Both countries must exist and the subordinate must retain land.
              </div>
            )}
            {repeated.length > 0 && (
              <div style={{ color: "#fbbf24", fontSize: "0.62rem", lineHeight: 1.35, marginTop: "0.25rem" }}>
                Already chosen in another impact: <span data-no-translate>{repeated.join(", ")}</span>
              </div>
            )}
          </div>
        );
      })}
      <div>
        <button type="button" className="oh-tap-row" style={buttonStyle} onClick={() => onChange([...rows, { type: "transfer", regions: [], to: "", from: "" }])}>
          + Add impact
        </button>
      </div>
    </div>
  );
};

export default ScriptedImpactsEditor;
