/** PREFIXES are the SPARQL prefixes the example's queries share. */
export const PREFIXES = `
PREFIX holon: <https://w3id.org/holon/>
PREFIX person: <urn:ms:person:>
PREFIX space: <urn:ms:space:>
PREFIX ex: <https://example.org/>`;

/**
 * LOCAL_VIEW lists what the woodshop knows about Ada: her declaration in the
 * root registry, and the facts on the woodshop's presence node for her.
 */
export const LOCAL_VIEW = `${PREFIXES}
SELECT ?property ?value ?scope WHERE {
  GRAPH <urn:holarchy:MS> {
    <urn:holarchy:MS> holon:root ?root .
    ?root holon:hasRegistryGraph ?rootRegistry .
    space:Woodshop holon:hasRegistryGraph ?localRegistry .
  }
  {
    GRAPH ?rootRegistry { person:Ada ?property ?value }
    BIND("declared" AS ?scope)
  } UNION {
    GRAPH ?localRegistry {
      space:Woodshop holon:hasPresence ?presence .
      ?presence holon:entity person:Ada ; ?property ?value .
      FILTER(?property != holon:entity)
    }
    BIND("local to the woodshop" AS ?scope)
  }
}`;

/**
 * PROJECT rebuilds the projection graph from the holarchy graph, every
 * registry the holarchy names, and the scene graph.
 */
export const PROJECT = `${PREFIXES}
DROP SILENT GRAPH <urn:projection:MS> ;
INSERT { GRAPH <urn:projection:MS> { ?s ?p ?o } } WHERE {
  { GRAPH <urn:holarchy:MS> { ?s ?p ?o } }
  UNION {
    GRAPH <urn:holarchy:MS> { ?holon holon:hasRegistryGraph ?registry }
    GRAPH ?registry { ?s ?p ?o }
  }
  UNION { GRAPH <urn:scene:MS> { ?s ?p ?o } }
}`;

/**
 * ADMITS derives holon:admits from admission by role or by credential. Worlds
 * has no sh:rule, so it runs as an update (worlds-sdk-ts#374).
 */
export const ADMITS = `${PREFIXES}
INSERT { GRAPH <urn:projection:MS> { ?holon holon:admits ?person } }
WHERE { GRAPH <urn:projection:MS> {
  ?holon a holon:Holon .
  { ?holon holon:admitsRole ?role . ?person holon:hasRole ?role }
  UNION
  { ?holon holon:admitsHolderOf ?credential .
    ?person holon:holdsCredential ?credential }
} }`;

/** SHAPES refuses a move into a space the person prefers not to enter. */
export const SHAPES = `
<urn:ms:shape:Preference> a sh:NodeShape ;
  sh:targetSubjectsOf ex:prefersNotToEnter ;
  sh:property [
    sh:path holon:currentPlace ;
    sh:disjoint ex:prefersNotToEnter ;
    sh:message "is in a space they prefer not to enter"
  ] .`;
