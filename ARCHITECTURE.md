# Architecture

This document describes the stable architecture of `@wazootech/worlds-sdk` and how it
relates to the Worlds ecosystem.

## Package topology

`@wazootech/worlds-sdk` ships the core client abstractions and the in-memory RDF/JS
backend. Durable backends are the other packages in this repository, released
at the same version.

### In this package

| Export                                | Role                                                                               |
| ------------------------------------- | ---------------------------------------------------------------------------------- |
| `@wazootech/worlds-sdk`               | Root barrel: `WorldsSdk`, interfaces, patch types, embedding-service, quad-chunker |
| `@wazootech/worlds-sdk/quad-store`    | Quad import/export API, RDF formats, patch transactions                            |
| `@wazootech/worlds-sdk/search-index`  | Search index interface and types                                                   |
| `@wazootech/worlds-sdk/sparql-engine` | SPARQL engine interface                                                            |
| `@wazootech/worlds-sdk/rdfjs`         | In-memory `RdfjsQuadStore` and `RdfjsSearchIndex` over the engine's `MemoryStore`  |
| `@wazootech/worlds-sdk/shacl`         | Checks a write against a world's SHACL shapes (see below)                          |
| `@wazootech/worlds-sdk/ai-sdk`        | Vercel AI SDK embedding service                                                    |

### External durable backends

| Package                                                                                                                                                                         | Persistence                | Search                      | Status                                                                                                                                          |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- | --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| [`@wazootech/worlds-sqlite`](https://www.npmjs.com/package/@wazootech/worlds-sqlite) ([repo](https://github.com/wazootech/worlds-sdk-ts/tree/main/packages/sqlite))             | Local file (`node:sqlite`) | Hybrid FTS5 + sqlite-vec    | **Available** — full SDK factory (`createSqliteWorldsSdk`); canonical SQLite-family source of truth via its driver-free `./sql-core` plan layer |
| [`@wazootech/worlds-cloudflare`](https://www.npmjs.com/package/@wazootech/worlds-cloudflare) ([repo](https://github.com/wazootech/worlds-sdk-ts/tree/main/packages/cloudflare)) | D1 (miniflare-tested)      | FTS5 keyword via `sql-core` | **Available** — full SDK factory (`createCloudflareWorldsSdk`); consumes `@wazootech/worlds-sqlite/sql-core`; Vectorize planned                 |

The Deno KV backend (`@worlds/denokv`) is
[archived](https://github.com/wazootech-archive/worlds-denokv); `@wazootech/worlds-cloudflare` (D1)
is the supported cloud durable backend. Backend maturity: every durable backend
ships a full SDK factory through the standard `create*WorldsSdk` assembly.
`@wazootech/worlds-sqlite` is additionally the **source of truth for SQLite-family SQL
logic** — it is the easiest backend to test locally (synchronous `node:sqlite`)
and publishes the shared, driver-free `./sql-core` layer that
`@wazootech/worlds-cloudflare` consumes for the commit sequence
(`commitSqlPatch`, `rebuildSqlSearchIndex`), FTS sanitization, chunk DDL,
keyword branch plans, search-result identity, and the quad pattern SQL that
D1's column-per-position table uses (see
[docs/sql-driver-design.md](docs/sql-driver-design.md)). Quad storage layout and
each vector-search dialect intentionally stay backend-local. Per the
[de-escalated durable-backend seam decision](#durable-backend-seam-removed-from-worldssdk-de-escalated)
below, the provider-strategy vocabulary stays backend-internal.

Durable backends implement the same quad store, search index, and SPARQL
interfaces. Each ships its own factory, such as `createSqliteWorldsSdk`, that
assembles a `WorldsSdk` internally.

### Parked backends

Three stores were parked on 2026-12-19 so that a storage change lands in two
durable backends instead of five:

| Package                       | Why it was parked                                                                                                                |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `@wazootech/worlds-postgres`  | No known user. Parallel imports sometimes fail with `deadlock detected`.                                                         |
| `@wazootech/worlds-libsql`    | SQLite covers the local file. Parallel writers sometimes fail with `database is locked`.                                         |
| `@wazootech/worlds-indexeddb` | It can't share the SQL code. Erase runs in several transactions ([#446](https://github.com/wazootech/worlds-sdk-ts/issues/446)). |

Version 0.16.3 of each stays on npm and works with version 0.16.3 of the SDK. It gets
no more releases. The code and its tests are at the tag
[`parked-stores-2026-12-19`](https://github.com/wazootech/worlds-sdk-ts/tree/parked-stores-2026-12-19).

One comes back when a named user needs it, and when it passes the shared tests,
`checkConcurrentWriters` among them, on a real server or browser in CI.

### Where a change lands

A world must behave the same on every backend. Packages depend in layers, and
each is published before the next can use it:

```text
sparql-engine
  └─ worlds-sdk          interfaces, in-memory reference, @wazootech/worlds-sdk/testing
       └─ worlds-sqlite  sql-core: the shared SQL commit
            └─ worlds-cloudflare  (+ reasoner)  ← worlds-api runs on this one
```

A change to storage behavior goes down the layers in this order:

1. **`worlds-sdk`**: the interface, the in-memory reference, and cases in the
   shared tests (`runCommitConformanceSuite`, `runParitySuite`,
   `runProvenanceConformanceSuite` and `runHistoryConformanceSuite`).
2. **`worlds-sqlite`**: `sql-core`, which `worlds-cloudflare` reuses.
3. **`worlds-cloudflare`**, which runs the shared tests and adds only what D1
   needs.

Starting from the hosted backend instead leaves the others behind. This
happened with provenance (#221): it reached `worlds-cloudflare` and the
in-memory store first. In every store it is off unless the SDK is created with
`provenance: { enabled: true }`; while it is off, `provenance()` and every
history call reject with the SDK's `PROVENANCE_OFF_MESSAGE` and
`HISTORY_OFF_MESSAGE`.

## Runtime model

### Dependency injection

`WorldsSdk` (in `src/client/client.ts`) is a portable facade. All storage and
query behavior is provided through injected dependencies:

```typescript
interface WorldsSdkOptions {
  quadStore?: QuadStoreInterface;
  sparqlEngine?: SparqlEngineInterface;
  searchIndex?: SearchIndexInterface;
}
```

`WorldsSdk` delegates each operation to the injected layer:

| WorldsSdk method | Delegates to             |
| ---------------- | ------------------------ |
| `import`         | `quadStore.import()`     |
| `export`         | `quadStore.export()`     |
| `sparql`         | `sparqlEngine.execute()` |
| `search`         | `searchIndex.search()`   |
| `reindex`        | `searchIndex.reindex()`  |

**Graph-agnostic guarantee (workspace#71, #179):** A world's quads may span the
default graph and any number of named graphs (unbounded). No backend or SDK code
constrains a world to a single graph — search scopes by graph via
`QuadFilter.graphs`, SPARQL queries across graphs, and import/export preserves
all graph membership.

### In-memory topology (dev, tests, demos)

```typescript
import { WorldsSdk } from "@wazootech/worlds-sdk";
import { MemoryStore, WazooSparqlEngine } from "@wazootech/sparql-engine";
import { RdfjsQuadStore, RdfjsSearchIndex } from "@wazootech/worlds-sdk/rdfjs";

const store = new MemoryStore();
const client = new WorldsSdk({
  quadStore: new RdfjsQuadStore({ store }),
  searchIndex: new RdfjsSearchIndex(store),
  sparqlEngine: new WazooSparqlEngine({ store }),
});
```

### Durable topologies

Durable backends wrap their own `*QuadStore`, `*SearchIndex`, and `*RdfjsStore`
implementations inside the factory:

```typescript
import { createSqliteWorldsSdk } from "@wazootech/worlds-sqlite";
```

The factory returns the same `WorldsSdkInterface` contract. Application code
never needs to import the concrete store implementations directly unless doing
custom assembly.

## Query and retrieval model

The system uses a two-hop discovery pattern.

### Step 1: Search

Call `client.search()` with a keyword to discover subject IRIs. Search blends
keyword FTS5 and optional vector embeddings via Reciprocal Rank Fusion (RRF).
The `search-index-interface.ts` defines the contract; the in-memory
`RdfjsSearchIndex` provides a simple keyword filter over the in-memory store.
Durable backends support hybrid (FTS5 + vector), keyword-only, and semantic-only
modes.

### Step 2: SPARQL

Use the subject IRI from search results in a grounded SPARQL query to retrieve
exact graph facts. This is an exact, deterministic traversal, not a similarity
search.

```typescript
const searchResults = await client.search({ query: "explores" });
const subject = searchResults.results[0].subject;
const sparqlResponse = await client.sparql({
  query: `SELECT ?property ?object WHERE { <${subject}> ?property ?object }`,
});
```

### Why not one step?

- Search provides fuzzy/approximate retrieval but cannot express graph
  relationships (joins, filters, transitive closures).
- SPARQL provides precise graph traversal but cannot rank by semantic
  similarity.
- Combining them delivers both discovery and precision without depending on a
  single unreliable retrieval mode.

## SPARQL engine choice

`@wazootech/worlds-sdk` is engine-agnostic: the `SparqlEngineInterface` abstraction
(`execute(request)`) makes any engine swappable without changing client code.
The single engine shipped today is:

- **Wazoo** — [`@wazootech/sparql-engine`](https://www.npmjs.com/package/@wazootech/sparql-engine) is
  the opinionated minimal default. It is a zero-runtime-dependency SPARQL 1.1 &
  1.2 engine that implements `SparqlEngineInterface`, drops into a `WorldsSdk`
  unchanged, and runs over any `rdfjs.Store` (the engine's `MemoryStore` here;
  `SqliteStore` in the SQLite backend). It covers SELECT / ASK / CONSTRUCT
  / DESCRIBE plus UPDATE, enforces `timeoutMs`, and accepts a request-level
  `baseIri`.

A custom engine remains feasible through `SparqlEngineInterface`.

This replaces an earlier decision. In July 2026 the SDK chose an existing
engine over a custom one, because writing a SPARQL engine from scratch looked
like months of work. That record lives in an archived, private repository and is
superseded. Wazoo started `@wazootech/sparql-engine` in August 2026 to get an
engine with zero runtime dependencies that runs in the browser, and it now
passes the W3C SPARQL 1.1 evaluation suite (see its
[README](https://github.com/wazootech/sparql-engine#compatibility)).

## SHACL checks on write

`validateWrite` in `src/shacl/` decides whether a write would break a world's
shapes. A storage package gives it the patch and a `ShaclSource` that reads the
world, and commits only if it resolves.

- **Shapes live in the world**, in the named graph
  `https://wazoo.dev/ns/worlds#shapes`. `https://schema.wazoo.dev/ShapesGraph` is
  its new address: shapes at either are read as one shapes graph, and all of them
  are enforced. Our own code still writes the older address
  ([workspace#134](https://github.com/wazootech/workspace/issues/134)). All other
  graphs together are the data.
  A shape can't be limited to one named graph: finding the affected nodes
  ignores graphs, and no use so far needs one graph checked alone. If you need
  it, comment on [#378](https://github.com/wazootech/worlds-sdk-ts/issues/378).
- **Only affected nodes are checked.** From the shapes, `collectReads` works out
  every kind of fact a check looks at. Following those backwards from the changed
  facts gives the nodes to check. Only the facts those checks ask for are loaded.
- **Only new violations count**, so shapes can be added to data that breaks them.
  A violation is new when the node being checked didn't have it before the write.
- **Shapes are checked when they are written.** Anything that can't be enforced on
  every write is refused then: misspelled terms, `sh:sparql`, paths that repeat
  without end, shapes that refer to themselves, patterns with look-ahead or
  back-references, and patterns of more than 4,000 characters or 1,000 compiled
  steps.
- **The validator is `rdf-validate-shacl`**, at the version the wiki CLI uses, so
  both give the same answers. Three parts are replaced: pattern matching, which
  could hang, class checks, which never ended for classes that contain each other,
  and the limit after which it passes a node it has checked 50 times.
- **Two writes at the same moment** can each be valid and break a shape together,
  unless the storage package runs the check and the commit in one transaction.

`whole-world.test.ts` compares the result with a check of the whole world, before
and after random writes. Set `SHACL_ROUNDS` to try more of them.

## Scale considerations

## Decision records

Decisions that shape the package's architecture and must not be re-litigated in
review live here, indexed by the wayfinder map
([workspace#8](https://github.com/wazootech/workspace/issues/8)).

### Durable-backend seam: removed from `@worlds/sdk` (de-escalated)

**Date:** 2026-08-18 · **Status:** Accepted · **Canonical tickets:**
[worlds-sdk-ts#170](https://github.com/wazootech/worlds-sdk-ts/issues/170)
(reopened),
[worlds-sdk-ts#172](https://github.com/wazootech/worlds-sdk-ts/issues/172) ·
**Names:** `@worlds/x` is now `@wazootech/worlds-x`

`@worlds/sdk/durable-backend` shipped the provider-seam strategy interfaces
(`ConnectionDriver`, `SchemaBuilder`, `SearchQueryBuilder`) as the **documented
shape of a durable backend**, types-only. Review (2026-08-18) concluded the seam
is premature public abstraction (YAGNI):

- **Zero published consumers.** The only JSR dependent of `@worlds/sdk` is
  `@worlds/libsql`, and it does not import the subpath. The seam's only planned
  consumer was the in-flight worlds-libsql#17.
- **No evidence-backed future adoption.** The parked backends (`@worlds/sqlite`,
  `@worlds/postgres`) are built and shipping on raw provider clients; conforming
  later would be a rewrite. `@worlds/denokv` is archived.
- **The sdk ships zero SQL.** A published vocabulary contract with one consumer
  is premature public abstraction.

The three concrete strategy classes lived on as **private worlds-libsql
vocabulary** (`LibsqlConnectionDriver`, `LibsqlSchemaBuilder`,
`LibsqlSearchQueryBuilder`) — backend-internal, not a published sdk contract.
Cross-backend composition remains at the `WorldsSdk` seam (`QuadStoreInterface`
/ `SearchIndexInterface` / `SparqlEngineInterface`). Do not re-add a
provider-seam subpath to `@worlds/sdk` in review. Supersedes the seam decisions
recorded in
[worlds-sdk-ts#168](https://github.com/wazootech/worlds-sdk-ts/issues/168) and
[worlds-sdk-ts#170](https://github.com/wazootech/worlds-sdk-ts/issues/170).

## Non-goals

- The hosted Worlds API client (`@wazootech/worlds-sdk/wazoo`) is available via
  `createWazooSdk`, backed by `@wazootech/worlds-client`.
- Durable/immediate persistent backends (SQLite, D1) are not implemented inside this
  package. They ship as the other packages in this repository, with their own
  dependency profiles.
- Provider-specific embedding implementations (e.g. OpenAI, Anthropic,
  Gemini-specific embedding code) should not be added to the core package unless
  they are intentionally exported abstractions.
- This package does not run performance benchmarks as part of CI. Benchmarks
  live in the storage packages; only `packages/sqlite` gates on one in CI.

## Agent integration

For AI agents consuming the `WorldsSdk` API via tools:

1. Call `client.search()` with a keyword. Use the returned `subject` IRI (not
   `text` alone) as the binding for SPARQL.
2. Call `client.sparql()` for graph traversal. Start with a subject-bound query
   (`SELECT ?p ?o WHERE { <uri> ?p ?o }`).
3. Use exact literals from SPARQL bindings for final answers. Say "not found"
   instead of guessing.

See [AGENTS.md](AGENTS.md) for detailed agent coding rules and conventions.

## Related documents

- [AGENTS.md](AGENTS.md) — Imperative coding rules, naming conventions, CI
  guidance (read this before writing code).
- [README.md](packages/sdk/README.md) — User-facing overview, quickstart, and examples.
