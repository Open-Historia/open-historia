/*! Open Historia — the war room on the forces engine: what is known of the other side's plans © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The war room's "What is known of theirs" (forcesRoom.jsx), as the old room had
// it for a battlefield (warRoom.jsx): what the player's agents have carried off
// of other countries' plans (runtime/forces/intel.js knownPlans), each country's
// in its own colour on the map, laid out in the formation it was deployed in;
// where each came from; who leads those countries; and what the game's
// difficulty gives the countries at war with the player, so that the edge is
// never a hidden one (runtime/forces/edge.js).
//
// Nothing in what an agent sends says whether it is true: an agent the other
// side has turned sends what it is fed, and is shown as any other.
//
// In a shared game a government is sent only what its own agents carried off
// (runtime/forces/state.js forcesForViewer, `known`): that is what is shown.
//
// And the player's own DIVERSIONS: a way drawn on the map with the Move key,
// made to look like so many formations (those picked out), to be stolen and
// never made (runtime/forces/ops.js `feint`). An agent of another country's
// that the player has turned sends them home as his plan, and that country
// digs in against them (runtime/forces/intel.js). Each is drawn dotted on the
// map, and lasts until time next passes.

import React, { useEffect, useMemo, useState } from "react";
import { getWarRoom, setWarRoom, takeTool, useWarRoom } from "../Map/warRoomStore.js";
import { createOwnerRgbResolver, ownerDisplayCss } from "../Map/ownerColors.js";
import { getNationColors } from "../../runtime/assets.js";
import { edgePercent, forcesEdgeOf } from "../../runtime/forces/edge.js";
import { knownPlans } from "../../runtime/forces/intel.js";
import { nameKey } from "../../runtime/forces/parties.js";
import { isActiveFeatureEnabled } from "../../runtime/gameFeatures.js";
import { humanCountriesOf } from "../../runtime/humanPolities.js";
import { FormationWords } from "./forcesDeployedWords.jsx";
import { AMBER, BONE_FAINT, BONE_SOFT, keyStyle, linkStyle, stencilStyle, trayStyle } from "./warRoomLook.js";

const softText = { color: BONE_SOFT, fontSize: "0.74rem", lineHeight: 1.45 };
const list = (value) => (Array.isArray(value) ? value : []);
const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const NO_PLANS = Object.freeze([]);
// The colour of a country nobody has a colour for.
const UNCOLOURED = "#9aa3ad";

const Name = ({ children }) => <span data-no-translate>{children}</span>;

const Heading = ({ children }) => (
  <div style={{ alignItems: "center", display: "flex", gap: "0.55rem", marginTop: "0.9rem" }}>
    <div style={stencilStyle}>{children}</div>
    <div aria-hidden="true" style={{ background: "var(--oh-grey-border)", flex: 1, height: "1px" }} />
  </div>
);

// Each country's colour as the map draws its counters (Map/ForcesLayers.jsx).
const useOwnerColours = (world) => {
  const [colorMap, setColorMap] = useState({});
  useEffect(() => {
    let cancelled = false;
    const refresh = () => {
      getNationColors()
        .then((next) => {
          if (!cancelled) setColorMap(next ?? {});
        })
        .catch(() => {});
    };
    refresh();
    window.addEventListener("oh:colors-updated", refresh);
    return () => {
      cancelled = true;
      window.removeEventListener("oh:colors-updated", refresh);
    };
  }, []);
  const overrides = world?.polityOverrides;
  const groups = world?.groups;
  return useMemo(() => {
    const resolve = createOwnerRgbResolver(colorMap, overrides);
    return (name) => groups?.[name]?.color || ownerDisplayCss(resolve, name, UNCOLOURED);
  }, [colorMap, overrides, groups]);
};

// What a plan means to do, in words: told by the places' names, never by what the order keeps.
const PlanWords = ({ plan, names }) => {
  const regions = list(plan.regions).map((id) => names.region(id)).filter(Boolean);
  const end = plan.ways[0]?.at(-1) ?? null;
  const where = end ? names.at(end[0], end[1]) : null;
  const place = where ? where.town || where.region : "";
  const there = place ? <Name>{place}</Name> : <>a place on the map</>;
  const those = regions.length > 0
    ? <><Name>{regions.slice(0, 3).join(", ")}</Name>{regions.length > 3 && <> and {regions.length - 3} more</>}</>
    : there;
  if (plan.kind === "take") return <>Take {those}</>;
  if (plan.kind === "attack") {
    if (regions.length > 0) return <>Attack the enemy in {those}</>;
    if (plan.target) return <>Attack the troops of <Name>{plan.target}</Name></>;
    return <>Attack toward {there}</>;
  }
  if (plan.kind === "move") return <>Move to {there}</>;
  if (plan.kind === "withdraw") return <>Fall back to {there}</>;
  if (plan.kind === "man") return <>Man a fortified line</>;
  return <>Hold their ground</>;
};

// Where what is known of a country came from: an agent inside it (in its capital, where the game names one), or the
// player's aircraft over its troops.
const SourceWords = ({ source, capitalOf }) => {
  const capital = typeof capitalOf === "function" ? clean(capitalOf(source.inside)) : "";
  if (source.by === "air") return <>Seen by your aircraft over the troops of <Name>{source.inside}</Name>.</>;
  if (capital) return <>From your agent in <Name>{capital}</Name>, <Name>{source.inside}</Name>.</>;
  return <>From your agent in <Name>{source.inside}</Name>.</>;
};

// The section, for the room's drawer.
//   world, game, forces, view   as the room reads them (forcesRoom.jsx)
//   names                       its place namer (forcesRoomData.js placeNamer)
//   act                         the room's op sender (runtime/forcesWrites.js sendForcesOp, with its notice)
//   locked                      whether nothing can be ordered just now (a turn is being resolved)
export const ForcesIntel = ({ world, game, forces, view, names, act = null, locked = false }) => {
  const player = clean(game?.country);
  const espionage = isActiveFeatureEnabled("espionage");
  const played = useMemo(() => humanCountriesOf(game), [game]);
  const colourOf = useOwnerColours(world);
  const placeOfRegion = useMemo(() => {
    const atlas = view?.atlas;
    return atlas ? (id) => {
      const at = atlas.indexOf.get(id);
      return at === undefined ? null : atlas.regions[at].at;
    } : null;
  }, [view]);
  const intel = useMemo(() => {
    if (!forces || !player) return { plans: NO_PLANS, sources: NO_PLANS, double: false };
    const read = knownPlans({ forces, spies: espionage ? world?.spies : [], viewer: player, played, placeOfRegion, seed: clean(game?.gameDate) });
    // (In a shared game the orders themselves are not sent: what its agents carried off is.)
    return Array.isArray(forces.known) ? { ...read, plans: forces.known } : read;
  }, [forces, world, player, played, placeOfRegion, espionage, game?.gameDate]);
  const [pointed, setPointed] = useState("");

  // Each country's plans drawn on the map in its own colour (Map/WarRoomLayers.jsx), while the section is shown.
  useEffect(() => {
    setWarRoom({ known: intel.plans.map((plan) => ({ id: plan.id, kind: "order", ways: plan.ways, colour: colourOf(plan.owner) })) });
  }, [intel, colourOf]);
  useEffect(() => () => setWarRoom({ known: [] }), []);
  const point = (id) => {
    setPointed(id);
    setWarRoom({ pointed: id });
  };

  // What the difficulty gives the countries at war with the player (the same for all of them).
  const edge = useMemo(() => {
    const edgeOf = forcesEdgeOf({ difficulty: clean(game?.difficulty), players: played, wars: world?.wars });
    for (const war of list(world?.wars)) {
      if (clean(war?.status).toLowerCase() === "ended") continue;
      for (const name of [...list(war.sideA), ...list(war.sideB)]) {
        const given = edgePercent(edgeOf(name));
        if (given) return given;
      }
    }
    return null;
  }, [game?.difficulty, played, world?.wars]);

  const byOwner = useMemo(() => {
    const groups = new Map();
    for (const plan of intel.plans) {
      const key = nameKey(plan.owner);
      (groups.get(key) ?? groups.set(key, { owner: plan.owner, plans: [] }).get(key)).plans.push(plan);
    }
    return [...groups.values()];
  }, [intel]);
  const isPlayed = (name) => played.some((other) => nameKey(other) === nameKey(name));

  // The player's diversions, drawn dotted on the map (Map/warRoomGeometry.js, tone "decoy").
  const feints = useMemo(() => list(forces?.feints).filter((feint) => nameKey(feint.owner) === nameKey(player)), [forces, player]);
  useEffect(() => {
    setWarRoom({ plans: feints.map((feint) => ({ id: feint.id, kind: "diversion", ways: [feint.way] })) });
  }, [feints]);
  useEffect(() => () => setWarRoom({ plans: [], feinting: false }), []);
  // A diversion is drawn with the Move key: put down, it is a Move again (forcesRoom.jsx reads `feinting`).
  const feinting = useWarRoom((state) => state.feinting === true);
  const tool = useWarRoom((state) => state.tool);
  useEffect(() => {
    if (feinting && tool !== "move") setWarRoom({ feinting: false });
  }, [feinting, tool]);
  const drawFeint = () => {
    if (feinting) {
      setWarRoom({ feinting: false });
      if (getWarRoom().tool === "move") takeTool("move");
      return;
    }
    if (getWarRoom().tool !== "move") takeTool("move");
    setWarRoom({ feinting: true });
  };

  return (
    <div data-oh-forces-intel="">
      <Heading>What is known of theirs</Heading>
      {edge && (
        <div data-oh-war-room-edge="" style={{ ...softText, marginTop: "0.4rem" }}>
          At this difficulty the troops of the countries at war with you fight at {edge.power}% of their strength.
        </div>
      )}
      {byOwner.length === 0 && (
        <div style={{ ...softText, marginTop: "0.4rem" }}>
          {espionage
            ? <>Nothing. An agent inside one of their countries would send their planned movements here.</>
            : <>Nothing.</>}
        </div>
      )}
      {byOwner.map(({ owner, plans }) => (
        <div key={nameKey(owner)} data-oh-forces-intel-country="" style={{ marginTop: "0.45rem" }}>
          <div style={{ alignItems: "center", display: "flex", gap: "0.45rem" }}>
            <span aria-hidden="true" style={{ background: colourOf(owner), flex: "0 0 auto", height: "0.22rem", width: "0.95rem" }} />
            <div style={{ fontSize: "0.8rem", fontWeight: 700 }}><Name>{owner}</Name></div>
          </div>
          <div data-oh-war-room-commander="" style={softText}>
            {isPlayed(owner)
              ? <>Commanded by its player.</>
              : <>Led by its staff, which weighs its best plans against one another on copies of the war before it gives one.</>}
          </div>
          {plans.map((plan) => (
            <div
              key={plan.id}
              onPointerEnter={() => point(plan.id)}
              onPointerLeave={() => point("")}
              style={{ ...trayStyle(pointed === plan.id), marginTop: "0.3rem", padding: "0.4rem 0.5rem" }}
            >
              <div style={{ fontSize: "0.78rem", fontWeight: 650 }}><PlanWords plan={plan} names={names} /></div>
              {plan.shape && <div style={softText}><FormationWords kind={plan.shape} place={plan.shapeAt} /></div>}
              {plan.troops > 0 && <div style={softText}>About {plan.troops} formations</div>}
            </div>
          ))}
        </div>
      ))}
      {intel.sources.map((source) => (
        <div key={`${source.by}|${nameKey(source.inside)}`} style={{ color: BONE_FAINT, fontSize: "0.68rem", marginTop: "0.3rem" }}>
          <SourceWords source={source} capitalOf={view?.capitalOf} />
        </div>
      ))}

      {espionage && (
        <div data-oh-forces-diversions="">
          <Heading>Diversions</Heading>
          <div style={{ ...softText, color: intel.double ? AMBER : BONE_SOFT, marginTop: "0.4rem" }}>
            {intel.double
              ? <>The agent of theirs you turned will send them your diversions in place of your plans.</>
              : <>You have turned no agent of theirs, so there is nobody to show a diversion to. An agent of theirs you have not caught sends them your real plans.</>}
          </div>
          {feints.map((feint) => (
            <div key={feint.id} style={{ ...trayStyle(false), alignItems: "center", display: "flex", gap: "0.5rem", marginTop: "0.3rem", padding: "0.4rem 0.5rem" }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: "0.78rem", fontWeight: 650 }}>Diversion</div>
                <div style={softText}>made to look like {feint.troops} formations</div>
              </div>
              {typeof act === "function" && <button type="button" disabled={locked} onClick={() => act({ op: "unfeint", feint: feint.id })} style={linkStyle}>Remove</button>}
            </div>
          ))}
          {typeof act === "function" && (
            <div style={{ alignItems: "center", display: "flex", gap: "0.5rem", marginTop: "0.4rem" }}>
              <button type="button" className="oh-tap" disabled={locked} onClick={drawFeint} style={{ ...keyStyle(feinting, locked), fontSize: "0.7rem", padding: "0.3rem 0.5rem" }}>
                {feinting ? <>Cancel the diversion</> : <>Draw a diversion</>}
              </button>
            </div>
          )}
          {feinting && <div style={{ ...softText, marginTop: "0.3rem" }}>Draw on the map the way it is to seem to go. It is made to look like the formations picked out.</div>}
        </div>
      )}
    </div>
  );
};
