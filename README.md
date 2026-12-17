# @wazootech/worlds-sqlite

[![npm](https://img.shields.io/npm/v/%40wazootech%2Fworlds-sqlite)](https://www.npmjs.com/package/@wazootech/worlds-sqlite)
[![npm downloads](https://img.shields.io/npm/dm/%40wazootech%2Fworlds-sqlite)](https://www.npmjs.com/package/@wazootech/worlds-sqlite)

Local synchronous-SQLite durable backend for the Worlds client
([`@wazootech/worlds-sdk`](https://www.npmjs.com/package/@wazootech/worlds-sdk)) — single-process, local-file
storage over `node:sqlite` (Node/Deno) or `bun:sqlite` (Bun), with optional
`sqlite-vec` extension for vector search.

Part of the Worlds durable-backend family alongside `@wazootech/worlds-libsql` (Turso),
`@wazootech/worlds-postgres`, and `@wazootech/worlds-cloudflare`. The provider-strategy vocabulary
is backend-internal (per the de-escalated seam decision,
[worlds-sdk-ts#170](https://github.com/wazootech/worlds-sdk-ts/issues/170));
cross-backend interchangeability lives at the `@wazootech/worlds-sdk` `WorldsSdk` seam.

## Status

Two layers (plan:
[worlds-sqlite#1](https://github.com/wazootech/worlds-sqlite/issues/1)):

- **Layer 1 — RDF/JS quad primitive (`SqliteStore`): landed.** The store moved
  here from `@wazootech/sparql-engine/sqlite` (packaged with the worlds impl per the
  ecosystem pattern — `LibsqlRdfjsStore` lives in `@wazootech/worlds-libsql`,
  `PostgresRdfjsStore` in `@wazootech/worlds-postgres`), re-based on `n3`'s DataFactory
  (the `@wazootech/worlds-sdk` choice) with term identity parity-tested against the
  engine. Published as `@wazootech/worlds-sqlite` (root + `./rdfjs-store` subpath).
- **Layer 2 — Worlds impl (`createSqliteWorldsSdk`): landed.** The full L2 SDK
  surface shipped as part of the durable-backend parity campaign
  ([worlds-sqlite#7](https://github.com/wazootech/worlds-sqlite/issues/7),
  tracked on [workspace#59](https://github.com/wazootech/workspace/issues/59)):
  FTS5 keyword search plus optional `sqlite-vec` hybrid search (RRF `k=60`),
  graceful keyword-only degradation when the extension is unavailable, and a
  `createSqliteWorldsSdk` factory mirroring `createLibsqlSdk`.

The `SqliteStore` quad primitive moved here from
[`@wazootech/sparql-engine`](https://www.npmjs.com/package/@wazootech/sparql-engine) (the `./sqlite`
subpath it shipped in v0.3.x, graduated via
[sparql-engine#56](https://github.com/wazootech/sparql-engine/issues/56)). It
satisfies the engine's `createTransaction` hook with no cross-package import;
the worlds search layer composes on top (Layer 2).

## Install

```sh
npm install @wazootech/worlds-sqlite       # Node.js 22.13 or newer
bun add @wazootech/worlds-sqlite           # Bun
deno add npm:@wazootech/worlds-sqlite      # Deno
```

Deno waits a day before it installs a new release. To get one sooner, add
`--minimum-dependency-age=0` to the command.

Versions up to 0.8.3 were published on JSR as `@worlds/sqlite`. Only the name, the
registry and the license changed: every import path and export is the same, and so
is the database file. Move every Wazoo package in an app at once, because an app
that mixes old and new names loads two copies of the SPARQL engine, and two copies
can merge unrelated blank nodes in stored data.

## Surface

- **Landed (Layer 1):** `SqliteStore` (durable `rdfjs.Store` over a synchronous
  SQLite handle — `node:sqlite` DatabaseSync by default, `bun:sqlite` Database
  via `db`/`createHandle`; STRICT table, WAL + busy_timeout, term-keyed rows,
  lossless RDF-star payloads, `createTransaction()`), `MemoryStream`, term
  identity (`termKey`/`sameRdfTerm`), crash-recovery + term-key-parity suites.
- **Landed (Layer 2):** `createSqliteWorldsSdk` (root export) plus
  `./quad-store`, `./search-index`, and `./schema` subpaths — `SqliteQuadStore`,
  `SqliteSearchIndex` / `SqliteSearchQueryBuilder` (FTS5 + optional sqlite-vec
  hybrid with JS-side RRF `1/(60+rank)`), `SqliteSchemaBuilder`, and
  `createSqliteCommit` (the sqlite driver and dialect for the shared
  `commitSqlPatch`: quads, chunks and a replace-import wipe commit in one atomic
  transaction). Keyword-only FTS5 is fully functional without the `sqlite-vec`
  extension.
- **Landed (`./sql-core`):** the driver-free SQL plan layer shared across the
  SQLite-family backends — `sanitizeFtsQuery`/stopwords, `buildChunkFtsValue`,
  `buildSearchResultId`, the `chunks`/`chunks_fts` DDL emitters, keyword FTS5
  branch plans, filter-clause helpers, and the `SqlStatement` plan type. See
  below.

## Runtime support

### bun:sqlite

The SDK accepts a `bun:sqlite` `Database` directly:

```ts
import { Database } from "bun:sqlite";
import { createSqliteWorldsSdk } from "@wazootech/worlds-sqlite";

const sdk = await createSqliteWorldsSdk({
  path: "data.sqlite",
  createHandle: (path) => new Database(path),
});
// or pass a handle you already opened, as `db`.
```

The sqlite layer is typed against a minimal structural handle seam
(`AnySyncSqliteHandle`: `exec` / `prepare` / `close`, plus optional
`loadExtension`) satisfied by both `node:sqlite`'s `DatabaseSync` and
`bun:sqlite`'s `Database`. `createSqliteWorldsSdk({ db })` and
`SqliteStore({ db })` accept either; `createHandle` injects the default
construction for path-only usage. Both default handles permit loading extensions
when SQLite supports it. The SDK attempts to load `sqlite-vec` automatically.
A standalone `SqliteStore` leaves loading it to the caller.
`node:sqlite` is resolved lazily (never at module load), so Bun consumers
passing a `bun:sqlite` handle never load it — useful for Bun-only deployments
where `node:sqlite` is unavailable (e.g. Bun 1.3.x).

The claim is enforced, not asserted: the shared runtime-portability suite
(`src/sqlite/runtime-portability/`) runs the core `SqliteStore` +
`SqliteConnectionDriver` surface over both builtins — the `node:sqlite` leg in
the main CI job, the `bun:sqlite` leg in a pinned Bun CI job (see
`.github/workflows/ci.yml`). Any new runtime that provides an
`AnySyncSqliteHandle` can reuse the same suite via its own wrapper.

This repo is the **source of truth for SQLite-family SQL logic**: it is the
easiest backend to test locally (synchronous `node:sqlite`), so the shared
query/table logic lives here and downstream SQLite-family backends
(`@wazootech/worlds-libsql` today; D1 later) consume it via the `./sql-core` subpath. The
quad storage layout (term-key hexastore here vs column-per-position rows in
libsql) and each vector-search dialect (vec0 vs native libsql vectors)
intentionally stay backend-local.

## SQL core

`@wazootech/worlds-sqlite/sql-core` exports pure, driver-free building blocks: every
symbol emits inert `{sql, args}` plans or plain strings — no database handle, no
I/O. Backends execute the plans through their own connection drivers, which is
why synchronous `node:sqlite` and asynchronous LibSQL can share the same
emitters. The guardrail is enforced in CI by `bun run sql-core:purity`
(allowlist-based import check); keep new sql-core modules on that allowlist
(`@wazootech/worlds-sdk`, `@wazootech/sparql-engine`, `@rdfjs/types`, intra-package imports,
and `@std/assert` and `node:test` in tests only).

## Development

`bun install` sets up, `bun run ci` runs every check on the source, and
`bun run build && bun run check:package` builds the npm package, installs it in an
empty project, and uses it on Node.js, Bun and Deno, which must all be on your
PATH. CI runs that on Linux and Windows.

## Releases

Every push to `main` runs the [Publish workflow](.github/workflows/publish.yml),
which publishes only when `package.json`'s `version` is not yet on npm:

- **Release PR** (bumps `version`): merging it publishes the new version of
  `@wazootech/worlds-sqlite`.
- **Routine PR** (no bump): the Publish job skips green with a notice. That is
  expected, not a failure.

To release, bump `version` in `package.json` (a patch, unless the change breaks
callers) in the PR that should ship. A version with a suffix, such as
`0.9.0-rc.0`, goes to the `next` tag instead of `latest`.

npm accepts the publish because this repository's `publish.yml` is the package's
trusted publisher, so there is no npm token to store or rotate. After publishing,
a second job installs the new version from npm and checks it. If only that job
fails, re-run it on its own.

## License

[MIT](LICENSE). Versions up to 0.8.3, on JSR, are WTFPL.
