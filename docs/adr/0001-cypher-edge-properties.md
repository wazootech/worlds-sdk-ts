# ADR 0001: Map Cypher edge properties to RDF 1.2 reifiers

- **Status:** Proposed. Nobody has accepted it, and no Cypher code exists.
- **First written:** 2026-08-03. **Revised:** 2026-12-23.
- **Sources:** [#147](https://github.com/wazootech/worlds-sdk-ts/issues/147) and
  the feature request, [#146](https://github.com/wazootech/worlds-sdk-ts/issues/146)

## Context

[#146](https://github.com/wazootech/worlds-sdk-ts/issues/146) proposes
`client.cypher()`, so that people can query one world with SPARQL or Cypher.
Cypher relationships can have properties, as in
`[:DEPENDS_ON {version: "1.2"}]`. An RDF triple has no place for them, so we
need a mapping. Queries would depend on it, which makes it hard to change later.

## Proposed decision

1. The quad store stays the only source of truth. Cypher reads a view of the
   same quads that SPARQL reads. There is no second store.
1. An edge property is a statement about a _reifier_: a node that points at the
   edge's triple through `rdf:reifies`.
1. The mapping loses no data. Going from RDF to the property graph and back must
   return the same dataset.

### Example

`(a)-[:DEPENDS_ON {version: "1.2"}]->(b)` is stored as:

```turtle
PREFIX : <https://example.org/>
PREFIX rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#>

:a :dependsOn :b .
_:r rdf:reifies <<( :a :dependsOn :b )>> ;
    :version "1.2" .
```

A relationship variable binds to the reifier:

```sparql
PREFIX : <https://example.org/>
PREFIX rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#>

SELECT ?a ?b ?version WHERE {
  ?a :dependsOn ?b .
  ?r rdf:reifies <<( ?a :dependsOn ?b )>> ;
     :version ?version .
}
```

Triple terms are allowed only as objects. RDF 1.2 requires that, and
[`canonical-nquads.ts`](../../packages/sdk/src/client/quad-store/canonical-nquads.ts)
rejects them anywhere else. The first draft put one in subject position, which
does not work.

### Other mappings

| RDF                             | Property graph        |
| ------------------------------- | --------------------- |
| `rdf:type`                      | Node label            |
| Triple with a literal object    | Node property         |
| Triple with an IRI or node      | Relationship          |
| Statement about an edge reifier | Relationship property |

### Options

The proposal names two options, `relationshipPredicates` and `labelNamespace`.
They would be public API, so changing their meaning would be a breaking change.

- `relationshipPredicates`: which predicates become relationships.
- `labelNamespace`: the namespace that short labels expand to.

## Consequences

- SPARQL and Cypher answer from the same committed data, so nothing has to be
  synced.
- An edge with several reifiers has several sets of properties. The mapping
  must keep them apart.
- RDF does not treat a missing fact as false, while property graphs usually do.
  Each query type must document where its results differ.

## Alternatives considered

- **Old RDF reification** (`rdf:subject`, `rdf:predicate`, `rdf:object`): more
  triples per edge, and awkward to query.
- **A separate node per relationship in RDF 1.1:** every tool must know our
  convention.
- **A property-graph database, such as Memgraph or Neptune:** a second copy of
  the data that can fall behind. #146 keeps it as a possible later engine.

## To settle before accepting

- The defaults of both options, and how multi-valued predicates behave.
- What a relationship returns when its edge has no reifier, or several.
- Whether people want Cypher at all.
  [worlds-client-evals#40](https://github.com/EthanThatOneKid/worlds-client-evals/issues/40)
  proposes comparing the two languages.

## References

- [RDF 1.2 Concepts](https://www.w3.org/TR/rdf12-concepts/), a Candidate
  Recommendation on 2026-04-07
- [SPARQL 1.2 Query](https://www.w3.org/TR/sparql12-query/), a Working Draft on
  2026-06-25

Check their current status before you rely on them.
