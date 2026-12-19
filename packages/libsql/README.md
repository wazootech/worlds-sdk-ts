<p align="center">
  <a href="https://docs.wazoo.dev">
    <img src="https://wazoo.dev/assets/wazoo.svg" alt="Wazoo Worlds" width="120" />
  </a>
  <br /><br />
  <em>LibSQL/Turso storage and hybrid search backend for Worlds.</em>
  <br /><br />
  <a href="https://www.npmjs.com/package/@wazootech/worlds-libsql"><img src="https://img.shields.io/npm/v/@wazootech/worlds-libsql" alt="npm" /></a>
  <a href="https://www.npmjs.com/package/@wazootech/worlds-libsql"><img src="https://img.shields.io/npm/dm/%40wazootech%2Fworlds-libsql" alt="npm downloads" /></a>
  <a href="https://github.com/wazootech/worlds-sdk-ts/tree/main/packages/libsql"><img src="https://img.shields.io/badge/GitHub-black?logo=github" alt="GitHub" /></a>
  <a href="https://deepwiki.com/wazootech/worlds-sdk-ts"><img src="https://deepwiki.com/badge.svg" alt="Ask DeepWiki" /></a>
</p>

Standalone LibSQL package extracted from
[`@wazootech/worlds-sdk`](https://www.npmjs.com/package/@wazootech/worlds-sdk).

## Install

```sh
npm install @wazootech/worlds-libsql @libsql/client       # Node.js 22.13 or newer
bun add @wazootech/worlds-libsql @libsql/client           # Bun
deno add npm:@wazootech/worlds-libsql npm:@libsql/client  # Deno
```

Deno waits a day before it installs a new release. To get one sooner, add
`--minimum-dependency-age=0` to the command.

You create the LibSQL client and pass it in, so you choose where the data is:

- `createClient` from `@libsql/client` opens a local file (`file:data.db`), an
  in-memory database (`:memory:`) or a remote database.
- `createClient` from `@libsql/client/web` has no native code and only connects to
  a remote database, such as one on Turso. Use it on Cloudflare Workers, with the
  `nodejs_compat` flag, because this package uses `node:stream`.

Versions up to 0.7.3 were published on JSR as `@worlds/libsql`. Only the name, the
registry and the license changed: every import path and export is the same, and so
is the database. Move every Wazoo package in an app at once, because an app that
mixes old and new names loads two copies of the SPARQL engine, and two copies can
merge unrelated blank nodes in stored data.

## Usage

### Full client: quad store + search index + SPARQL

```typescript
import { createClient } from "@libsql/client";
import { createLibsqlWorldsSdk } from "@wazootech/worlds-libsql";

const databaseClient = createClient({ url: ":memory:" });
// The factory assembles the three strategy objects internally: a
// LibsqlConnectionDriver over the raw client, the schema builder, and the
// search-query builder. Callers just pass the LibSQL client.
const client = await createLibsqlWorldsSdk({ client: databaseClient });

await client.import({
  source: {
    kind: "serialized",
    data: `<http://example.com/alice> <http://example.com/knows> <http://example.com/bob> .`,
    contentType: "text/turtle",
  },
});

const [search, sparql] = await Promise.all([
  client.search({ query: "alice" }),
  client.sparql({
    query: `SELECT ?o WHERE { <http://example.com/alice> <http://example.com/knows> ?o }`,
  }),
]);
```

### Hybrid search

Run [the hybrid search example](examples/hybrid-search/main.ts) from this
folder, after `bun install` and `bun run build` at the repository root.

```sh
bun run example:hybrid-search
```

The example uses an in-memory database and two-dimensional toy embeddings.
A search for `bike` finds `mountain bike` by keyword and `road bicycle` by
vector similarity. A SPARQL query then finds the road bicycle's rider.
No API key or model download is needed.

To run it with Deno instead, run
`deno run --allow-all examples/hybrid-search/main.ts` from this folder.

### Provenance and history (opt-in)

A database can keep a record of when each quad was written or removed, by what,
and what it replaced, and the text of removed quads, so past states can be read.
It is off by default.

```ts
const sdk = await createLibsqlWorldsSdk({
  client,
  provenance: { enabled: true },
});
await sdk.startHistory();
const { commitId } = await sdk.import({
  source,
  provenance: { writer: "agent-1" },
});
const { results } = await sdk.provenance({ subject });
const { quads } = await sdk.stateAt({ commitId });
```

It works as on Cloudflare D1 (see its README): only real changes are recorded,
decided and written in the commit's own batch, and quads written before the
option was on have no records. The SQL is shared through
`@wazootech/worlds-sqlite/sql-core`.

### SPARQL only: the RDF/JS store + `WazooSparqlEngine` over LibSQL

When you only need SPARQL over an RDF/JS store backed by LibSQL (no chunk
search, no embeddings), wire `LibsqlRdfjsStore` directly into
`@wazootech/sparql-engine`'s `WazooSparqlEngine`:

```typescript
import { createClient } from "@libsql/client";
import { WazooSparqlEngine } from "@wazootech/sparql-engine";
import type { WazooSparqlEngineOptions } from "@wazootech/sparql-engine";
import {
  initializeLibsqlSchema,
  LibsqlConnectionDriver,
  LibsqlQuadStore,
  LibsqlRdfjsStore,
  LibsqlSchemaBuilder,
  LibsqlSearchQueryBuilder,
} from "@wazootech/worlds-libsql";

// A raw LibSQL client — in-memory here, any remote/embedded URL works.
const databaseClient = createClient({ url: ":memory:" });

// Create the quads table + covering indexes (no FTS/vector chunk schema).
const schemaBuilder = new LibsqlSchemaBuilder(32);
const connection = new LibsqlConnectionDriver(databaseClient);
await initializeLibsqlSchema(connection, schemaBuilder);

// The RDF/JS read source over LibSQL: match/countQuads via SQL index seeks.
const store = new LibsqlRdfjsStore({ connection });

// A quad store for writes (import/export/transaction); chunk projection
// is skipped by leaving searchIndexProjector unset.
const quadStore = new LibsqlQuadStore({
  connection,
  store,
  searchQueryBuilder: new LibsqlSearchQueryBuilder(32),
});

// SPARQL engine over the same LibSQL-backed store.
const sparqlEngine = new WazooSparqlEngine({
  store: store as unknown as WazooSparqlEngineOptions["store"],
  createTransaction: () => quadStore.createTransaction(),
});

await quadStore.import({
  source: {
    kind: "serialized",
    data: `<http://example.com/alice> <http://example.com/knows> <http://example.com/bob> .`,
    contentType: "text/turtle",
  },
});

const result = await sparqlEngine.execute({
  query: `SELECT ?o WHERE { <http://example.com/alice> <http://example.com/knows> ?o }`,
});
```

## Development

This package consumes the shared, driver-free SQL plan layer from
[`@wazootech/worlds-sqlite/sql-core`](https://www.npmjs.com/package/@wazootech/worlds-sqlite) — the FTS5
sanitizer/stopwords, `buildChunkFtsValue`, `buildSearchResultId`, the
`chunks_fts` DDL/triggers, and filter-clause helpers. The LibSQL-specific
dialect (native `vector32` columns, in-SQL RRF fusion over
`vector_top_k('idx_chunks_vector', ...)`, and the column-per-position quads
table) stays local to this repo.

At the repository root, `bun install` sets up and `bun run ci` runs every check
on the source. `bun run build && bun run check:package` builds the npm packages,
installs each in an empty project, and uses it on Node.js, Bun and Deno, which
must all be on your PATH. CI runs that on Linux and Windows.

## Releases

This package releases with the rest of the Worlds core at one shared version;
see [Releases](../sdk/README.md#releases).
Versions before 0.16.0 were published from the old `wazootech-archive/worlds-libsql` repository.

## License

[MIT](LICENSE). Versions up to 0.7.3, on JSR, are WTFPL.
