<p align="center">
  <a href="https://docs.wazoo.dev">
    <img src="https://wazoo.dev/assets/wazoo.svg" alt="Wazoo Worlds" width="120" />
  </a>
  <br /><br />
  <em>PostgreSQL quad store and search index for Worlds.</em>
  <br /><br />
  <a href="https://www.npmjs.com/package/@wazootech/worlds-postgres"><img src="https://img.shields.io/npm/v/@wazootech/worlds-postgres" alt="npm" /></a>
  <a href="https://www.npmjs.com/package/@wazootech/worlds-postgres"><img src="https://img.shields.io/npm/dm/%40wazootech%2Fworlds-postgres" alt="npm downloads" /></a>
  <a href="https://github.com/wazootech/worlds-sdk-ts/tree/main/packages/postgres"><img src="https://img.shields.io/badge/GitHub-black?logo=github" alt="GitHub" /></a>
  <a href="https://deepwiki.com/wazootech/worlds-sdk-ts"><img src="https://deepwiki.com/badge.svg" alt="Ask DeepWiki" /></a>
</p>

PostgreSQL quad store and search index for
[`@wazootech/worlds-sdk`](https://www.npmjs.com/package/@wazootech/worlds-sdk).

## Install

```sh
npm install @wazootech/worlds-postgres postgres       # Node.js 22.13 or newer
bun add @wazootech/worlds-postgres postgres           # Bun
deno add npm:@wazootech/worlds-postgres npm:postgres  # Deno
```

Deno waits a day before it installs a new release. To get one sooner, add
`--minimum-dependency-age=0` to the command.

[`postgres`](https://github.com/porsager/postgres) (postgres.js) is the client you
open and pass in. For tests and local work without a server, use `createPGliteSql`
from the main export instead: it runs Postgres in the same process, with
[PGlite](https://pglite.dev), which this package installs. The other exports don't
load PGlite.

Versions up to 0.4.2 were published on JSR as `@worlds/postgres`. Only the name and
the registry changed: every import path and export is the same, and so are the
tables. Move every Wazoo package in an app at once, because an app that mixes old
and new names loads two copies of the SPARQL engine, and two copies can merge
unrelated blank nodes in stored data.

## Usage

The SDK factory assembles the full facade (quad store + keyword search + SPARQL
engine) over a shared `postgres.Sql` surface:

```typescript
import postgres from "postgres";
import { createPostgresWorldsSdk } from "@wazootech/worlds-postgres/sdk";

const sql = postgres("postgres://localhost/worlds");
const sdk = await createPostgresWorldsSdk({ sql });
```

Reference subpaths mirror the other Worlds backends:

```typescript
import { PostgresQuadStore } from "@wazootech/worlds-postgres/quad-store";
import { PostgresSearchIndex } from "@wazootech/worlds-postgres/search-index";
import { PostgresRdfjsStore } from "@wazootech/worlds-postgres/rdfjs-store";
```

## Local examples

Run these examples from this folder, after `bun install` and `bun run build` at
the repository root. Both use
PGlite in memory, so you need no PostgreSQL server or API key.

- [Hello world](examples/hello-world/main.ts) writes two names to the quad
  store and reads them in alphabetical order with SPARQL.
- [Hybrid search](examples/hybrid-search/main.ts) searches for `bike` using
  PostgreSQL full-text search and pgvector. The example gives `road bicycle`
  the closest vector, but the keyword match puts `mountain bike` first.
  A SPARQL query then identifies the rider of the road bicycle.

```sh
bun run example:hello-world
bun run example:hybrid-search
```

To run the examples with Deno, build the package first.

```sh
bun run build
deno run --allow-all examples/hello-world/main.ts
deno run --allow-all examples/hybrid-search/main.ts
```

## Hybrid search

`PostgresSearchIndex.search` has two modes:

- **Keyword-only** (no embedding service): the reference's exact keyword
  semantics — case-insensitive substring over textual literals in the live quads
  table. This is the parity path.
- **Hybrid** (embedding service configured): Reciprocal Rank Fusion over the
  chunks table — a tsvector keyword branch (`to_tsvector`/`plainto_tsquery` in
  the configured `ftsLanguage`, default `"english"`) and a pgvector cosine
  branch, each ranked 1..topK and fused as `1/(60 + rank)` summed, consistent
  with `@wazootech/worlds-libsql`. A query-time embedding failure degrades to the keyword
  branch; an empty query runs the vector branch alone.

```typescript
import { createPostgresWorldsSdk } from "@wazootech/worlds-postgres/sdk";

const sdk = await createPostgresWorldsSdk({
  sql,
  embeddingService: myEmbeddingService,
  vectorDimensions: 1536,
  ftsLanguage: "english",
  textSplitter: new RecursiveCharacterTextSplitter({ chunkSize: 1000 }),
});
await sdk.import({ source }); // chunks are projected in the commit itself
await sdk.reindex(); // optional full rebuild (new splitter or embedding model)
const { results } = await sdk.search({ query: "hybrid query" });
```

Commits slice and `reindex()` slices long literal values into chunk rows via the
optional `textSplitter` (any `TextSplitterInterface`, e.g. LangChain's
`RecursiveCharacterTextSplitter`) — each piece is embedded and FTS-indexed
separately, consistent with `@wazootech/worlds-libsql`. Without a splitter, one chunk row
per textual literal is written (the identity default).

### Commit path

Commits run the shared SQL commit core (`@wazootech/worlds-sqlite/sql-core`, the same
`commitSqlPatch` the other SQL backends use) over a Postgres driver and dialect.
With an `embeddingService` set, a commit writes its quads, deletions,
replace-import wipe and chunk rows in **one SQL transaction**, so it lands whole
or not at all. Chunks and embeddings are computed before the transaction opens:
an embedding failure rejects the commit with nothing written (retry it).
`searchIndexOnImport` (default `"incremental"`) picks `"incremental"` (project
in every commit), `"deferred"` (skip projection during an import and rebuild
once after it) or `"disabled"` (never project at commit; use `reindex()`).
Without an `embeddingService` no chunk rows are kept and a commit writes quads
only.

`reindex()` is the full rebuild through the shared `rebuildSqlSearchIndex`. Each
page of quads is chunked and embedded first (each distinct text is embedded
once), then written in a single SQL transaction. An unscoped rebuild clears
every chunk row in its first page's transaction (also dropping rows of quads
that no longer exist), so a failure on a later page leaves the later pages
unindexed until it is run again. A scoped rebuild (`include`/`exclude`) replaces
only the rows of the quads in scope. The rebuild as a whole is not one
transaction.

### U+0000 in literals

U+0000 is supported. PostgreSQL `text` and `jsonb` can't hold it, so a term
value that contains it is stored escaped, in the key columns and in the
payload's `x` field instead of `v`. Such quads round-trip, match, and delete
like any other, and keyword search matches them exactly. Values without U+0000
are stored unchanged. Search chunk rows are search-only text, so there U+0000
becomes U+FFFD, and a hybrid search result shows U+FFFD in its `text`.

## Provenance and history

Pass `provenance: { enabled: true }` to `createPostgresWorldsSdk` to record
what each import and SPARQL update changes. Then `sdk.provenance(...)`,
`startHistory`, `stateAt` and `erase` work as on the other Worlds stores. The
records go into `<tableName>_provenance` in the same transaction as the quads,
so a failed write records nothing. `<tableName>_history_start` holds the
history start mark and `<tableName>_history_removed` the text of removed
facts. Commits to one world wait on a lock in `<tableName>_history_start`, so
writers in several processes keep the records true. With provenance on, the
quads table name may be at most 47 bytes, so every derived name fits
Postgres's 63-byte limit. Provenance is off by default.

## Parity

`bun run ci` runs a full-corpus parity suite (`runParitySuite` from
`@wazootech/worlds-sdk/testing`) comparing `createPostgresWorldsSdk` against the portable
in-memory reference (`@wazootech/worlds-sdk/memory`) over PGlite — search ordering is
compared set-wise, since SQL keyword-scan order is not a parity contract. The
shared commit conformance suite (`runCommitConformanceSuite`) runs against the
real commit path too, with all ten cases and the converged contract (atomic
commit, embedding failure throws, default `"incremental"`); see
`src/postgres/testing/commit-conformance.test.ts`.

## Development

At the repository root, `bun install` sets up and `bun run ci` runs every check
on the source. `bun run build && bun run check:package` builds the npm packages,
installs each in an empty project, and uses it on Node.js, Bun and Deno, which must all be on your
PATH. CI runs that on Linux and Windows.

## Releases

This package releases with the rest of the Worlds core at one shared version;
see [Releases](../sdk/README.md#releases).
Versions before 0.16.0 were published from the old `wazootech-archive/worlds-postgres` repository.

## License

[MIT](LICENSE)
