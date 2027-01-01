// The general's read-only roster shortcut. Only an exact label or command qualifies.
// Do not interpret sentences, mixed instructions, quoted dialogue or names as orders.
import { nameKey } from "../../runtime/forces/parties.js";
import { normalizeForces } from "../../runtime/forces/state.js";
import { COUNCIL_TALK } from "../../runtime/generalTalks.js";

const fold = (value) => String(value ?? "").normalize("NFKC").trim().toLowerCase();
export const isJointCommand = text => fold(text) === "/orders";
export const isGeneralStatus = (text, t) => {
  const request = fold(text).replace(/[?؟]$/, "").trim();
  return Boolean(request) && (request === "/status" || request === "status" || request === "summary"
    || request === fold(t("Status")) || request === fold(t("Summary")));
};

export const generalStatus = ({ text, armyId, player, forces }, t) => {
  if (!isGeneralStatus(text, t)) return null;
  const owner = nameKey(player);
  if (!owner || !armyId) return null;
  // A council speaks for its armies only. The shared map may also show foreign
  // divisions, and the player may have troops not assigned to a general.
  const all = normalizeForces(forces);
  const own = (entry) => nameKey(entry.owner) === owner;
  const armies = all.armies.filter((army) => own(army) && (army.id === armyId || armyId === COUNCIL_TALK));
  const ids = new Set(armies.map((army) => army.id));
  const units = all.formations.filter((unit) => ids.has(unit.army) && own(unit));
  if (!units.length) return null;
  const orders = new Set(units.map((unit) => unit.order).filter(Boolean));
  const strength = Math.round(units.reduce((sum, unit) => sum + unit.strength, 0) / units.length);
  const count = (state) => units.filter((unit) => unit.state === state).length;
  const dry = units.filter((unit) => unit.dry > 0 || unit.state === "cut-off").length;
  const fleets = all.fleets.filter(own);
  const wings = all.wings.filter(own);
  const assigned = order => order?.state === "standing" || order?.state === "under-way";
  const say = [
    [t("Divisions") + " " + units.length, t("Strength") + " " + strength + "%", t("Orders") + " " + orders.size],
    [t("Moving") + " " + count("moving"), count("fighting") + " " + t("fighting"), count("falling-back") + " " + t("falling back")],
    [dry + " " + t("out of supply"), count("cut-off") + " " + t("cut off")],
    ...(fleets.length ? [[t("Fleets") + " " + fleets.length, t("Orders") + " " + fleets.filter(ship => assigned(ship.order)).length]] : []),
    ...(wings.length ? [[t("Wings") + " " + wings.length, t("Orders") + " " + wings.filter(wing => assigned(wing.mission)).length,
      t("Readiness") + " " + Math.round(wings.reduce((sum, wing) => sum + wing.ready, 0) / wings.length) + "%"]] : []),
  ].map((line) => line.join(" · ")).join("\n");
  return { say, ops: [], notes: [] };
};
