/*! Open Historia - V3 representation applicability derived from native landscape channels. */
import { POLITICAL_REPRESENTATIONS as R, politicalSystemTypeOf, politicalLandscapeChannels, POLITICAL_RESPONSE_ATTRIBUTES } from "../../../runtime/politicalActors.js";
import { POLITICAL_PERCEPTION_FAMILIES, politicalPerceptionMetricKey } from "../../../runtime/politicalPerceptionRegistry.js";
export { POLITICAL_RESPONSE_ATTRIBUTES };
export const POLITICAL_PERCEPTION_FIELDS=Object.freeze(POLITICAL_PERCEPTION_FAMILIES.map(f=>f.key));
const perceptionAliases=new Map(POLITICAL_PERCEPTION_FAMILIES.flatMap(f=>f.aliases.map(alias=>[politicalPerceptionMetricKey(alias),f.key])));
export const canonicalPerceptionField=field=>perceptionAliases.get(politicalPerceptionMetricKey(field))||"";


const list=v=>Array.isArray(v)?v:[];
const representations=new Set(Object.values(R));

// Existing authored actors may contain custom system types. Preserve native
// compatibility: only a recognized type authorizes removal of obsolete
// generated obligations. Schema/metric selection uses explicit representation.
export function politicalDomainContract(actor,source=null){
  const rep=actor?.politicalSystem?.representation;
  const knownRepresentation=representations.has(rep);
  const knownSystem=Boolean(politicalSystemTypeOf(actor?.politicalSystem))&&knownRepresentation;
  const partyChannel=knownRepresentation&&politicalLandscapeChannels({parties:[],powerBlocs:[]},rep).find(c=>c.collection==="parties");
  const allowNewParties=!(knownSystem&&rep===R.NONE&&!list(source?.parties).length);
  return {
    representation:knownRepresentation?rep:null,
    knownSystem,
    allowNewParties,
    partyReferences:!knownSystem||Boolean(partyChannel)||list(actor?.parties).length>0,
    partyMetric:partyChannel?.metric??null,
    metricAllowed(collection,field){
      if(field==="seats")return collection==="parties";
      if(collection==="powerBlocs")return field==="influence";
      if(collection==="parties")return knownRepresentation?field===partyChannel?.metric:["support","influence"].includes(field);
      return false;
    },
  };
}

// Field routing for the V3 wire; canonical names match native actor fields.
// Runtime-derived behavioralDisposition/politicalPressures, stable IDs,
// provenance and role flags are not authorable model metadata.

const COMMON_IDENTITY=Object.freeze(["shortName","aliases","ideology","leader","color"]);
const PARTY_IDENTITY=Object.freeze(["nativeName","shortNameNative","role","founded","ideologyFamily","subideology","politicalPosition"]);
const BLOC_IDENTITY=Object.freeze(["kind","status"]);
export const politicalEntityIdentityFields=k=>[...COMMON_IDENTITY,...(k==="parties"?PARTY_IDENTITY:BLOC_IDENTITY)];
export const politicalEntityNumericalFields=k=>k==="parties"?["seats","support","influence"]:["influence"];
export const POLITICAL_ENTITY_CONTEXT_FIELDS=Object.freeze(["ideology","description","priorities","foreignPolicy","goals","internalStrategy","internalPressure","privateGoal"]);
const wireToCanonical=Object.freeze({nativeName:"nameNative",description:"publicDescription",priorities:"publicPriorities",foreignPolicy:"publicForeignPolicy",issues:"politicalResponse"});
export const canonicalEntityField=field=>wireToCanonical[field]||field;
export const wireEntityField=field=>Object.keys(wireToCanonical).find(k=>wireToCanonical[k]===field)||field;
export const politicalEntityFieldValue=(entity,field)=>POLITICAL_RESPONSE_ATTRIBUTES.includes(field)?entity?.politicalResponse?.[field]:entity?.[canonicalEntityField(field)];
export const politicalEntityFieldPresent=(entity,field)=>POLITICAL_RESPONSE_ATTRIBUTES.includes(field)
  ?Object.hasOwn(entity?.politicalResponse||{},field):Object.hasOwn(entity||{},canonicalEntityField(field));
export const politicalEntityOptionalFields=k=>[...new Set([...politicalEntityIdentityFields(k),...POLITICAL_ENTITY_CONTEXT_FIELDS,...POLITICAL_RESPONSE_ATTRIBUTES])];
export const politicalEntityAcquisitionFields=k=>new Set(["name","shortName","aliases",...(k==="parties"?["nativeName","shortNameNative","role"]:["kind","status"]),...politicalEntityNumericalFields(k)]);
