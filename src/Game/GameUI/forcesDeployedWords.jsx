/*! Open Historia — the formation an order is part of, in words © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// An order laid out as part of a formation (runtime/forces/deploy.js, generalFormations.js: a general's order to
// several formations, a country's staff) says so under its own words: "Part of a pincer round Monterrey". Told by the
// place's name, never by what the order keeps (runtime/forces/formationNames.js).

import React from "react";
import { formationKindOf } from "../../runtime/forces/formationNames.js";

const Name = ({ children }) => <span data-no-translate>{children}</span>;

// The formation `kind` laid out at `place`, in words. Nothing for an order that is part of none.
export const FormationWords = ({ kind, place = "" }) => {
  const there = <Name>{place}</Name>;
  const which = formationKindOf(kind);
  if (which === "border") return <>Part of a line held along the border at {there}</>;
  if (which === "screen") return <>Part of a thin screen along the border at {there}</>;
  if (which === "depth") return <>Part of a defence in depth on the border at {there}</>;
  if (which === "hedgehog") return <>Part of a hedgehog round {there}</>;
  if (which === "coastal") return <>Part of a coastal defence along the shore at {there}</>;
  if (which === "mountain") return <>Part of a hold on the high ground at {there}</>;
  if (which === "reserve") return <>Part of a reserve held back behind {there}</>;
  if (which === "line") return <>Part of a line abreast toward {there}</>;
  if (which === "wedge") return <>Part of a wedge driving at {there}</>;
  if (which === "echelon-left") return <>Part of an echelon led from the left toward {there}</>;
  if (which === "echelon-right") return <>Part of an echelon led from the right toward {there}</>;
  if (which === "column") return <>Part of a column along the way to {there}</>;
  if (which === "blitzkrieg") return <>Part of a blitzkrieg through {there}</>;
  if (which === "pincer") return <>Part of a pincer round {there}</>;
  if (which === "encirclement") return <>Part of an encirclement of {there}</>;
  if (which === "feint") return <>Part of a feint and a main thrust at {there}</>;
  return null;
};
