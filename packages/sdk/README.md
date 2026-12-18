<p align="center">
  <a href="https://docs.wazoo.dev">
    <img src="https://wazoo.dev/assets/wazoo.svg" alt="Wazoo Worlds" width="120" />
  </a>
  <br /><br />
  <em>Persistent, edge-native knowledge graph storage for agents.</em>
  <br /><br />
  <a href="https://www.npmjs.com/package/@wazootech/worlds-sdk"><img src="https://img.shields.io/npm/v/%40wazootech%2Fworlds-sdk" alt="npm" /></a>
  <a href="https://www.npmjs.com/package/@wazootech/worlds-sdk"><img src="https://img.shields.io/npm/dm/%40wazootech%2Fworlds-sdk" alt="npm downloads" /></a>
  <a href="https://github.com/wazootech/worlds-sdk-ts"><img src="https://img.shields.io/badge/GitHub-black?logo=github" alt="GitHub" /></a>
  <a href="https://deepwiki.com/wazootech/worlds-sdk-ts"><img src="https://deepwiki.com/badge.svg" alt="Ask DeepWiki" /></a>
</p>

- **Portable facade** — Unified `WorldsSdk` API that works across in-memory and
  LibSQL/Turso backends.
- **Search** — Hybrid retrieval combining keyword FTS5 and vector embeddings.
- **Query** — The zero-dependency Wazoo SPARQL engine as the opinionated minimal
  default.
- **In-memory RDF/JS** — Zero-setup, zero-dependency graph store and search (the
  engine's `MemoryStore`) for dev, tests, and demos.

## Install

### Package managers

```sh
npm install @wazootech/worlds-sdk @wazootech/sparql-engine       # Node.js 22 or newer
bun add @wazootech/worlds-sdk @wazootech/sparql-engine           # Bun
deno add npm:@wazootech/worlds-sdk npm:@wazootech/sparql-engine  # Deno
```

Deno waits a day before it installs a new release. To get one sooner, add
`--minimum-dependency-age=0` to the command.

The offline embedding service in `@wazootech/worlds-sdk/tfjs-use` needs
TensorFlow.js, which is not installed by default. To use it, also install
`@tensorflow/tfjs`, `@tensorflow/tfjs-core` and `@tensorflow/tfjs-backend-wasm`.

See [docs/runtime-compatibility.md](../../docs/runtime-compatibility.md) for what is
verified on Node.js, Bun, and Deno, and the known limitations.

Versions up to 0.11.2 were published on JSR as `@worlds/sdk`. Only the name and
the registry changed: every import path and export is the same. Move every Wazoo
package in an app at once, because an app that mixes old and new names loads two
copies of the SPARQL engine.

### CDN (browser / no build step)

[esm.sh](https://esm.sh) serves npm packages as ES modules — no install, no
bundler needed.

```html
<script type="importmap">
  {
    "imports": {
      "@wazootech/worlds-sdk": "https://esm.sh/@wazootech/worlds-sdk"
    }
  }
</script>
<script type="module">
  import { WorldsSdk } from "@wazootech/worlds-sdk";
</script>
```

Add a version to the address, such as `@wazootech/worlds-sdk@<version>`, so that
a new release can't change your page.

## Quickstart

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

await client.import({
  source: {
    kind: "serialized",
    contentType: "text/turtle",
    data: `@prefix ex: <http://example.org/> .
      ex:Alice ex:bio "Alice explores the depths." ;
               ex:location "Underdark" .`,
  },
});

const searchResults = await client.search({ query: "explores" });
const subject = searchResults.results[0].subject;

const sparqlResponse = await client.sparql({
  query: `SELECT ?property ?object WHERE { <${subject}> ?property ?object }`,
});
console.log(sparqlResponse);
```

> [!TIP]
> For production search and scale, use the durable LibSQL backend
> (`@wazootech/worlds-libsql`). The Deno KV backend (`@worlds/denokv`) is
> [archived](https://github.com/wazootech-archive/worlds-denokv); use `@wazootech/worlds-libsql`
> instead.

## How a fact moves through a world

![Worlds, part 1: writing a fact. An operator creates a world and mints a token; each agent turn, the agent curates what to keep; the SDK imports new facts, commits them as one atomic patch, and indexes them for search. A changed fact deletes the old triple and inserts the new one.](../../docs/diagrams/worlds-write.svg)

![Worlds, part 2: recalling a fact. The agent searches with keyword and vector retrieval to find subject IRIs, grounds them with an exact SPARQL query, and answers from graph facts.](../../docs/diagrams/worlds-read.svg)

Time runs left to right. The stroke shows who is acting: the agent (wave), SDK
or API code (solid), an operator (dashed), or nothing at all while the fact sits
in the world (dotted). Red marks steps that cannot be undone: world IDs are
immutable, token secrets are shown once, and Worlds keeps no history of deleted
triples yet. A commit skips triples the world already holds. Durable backends
such as [`@wazootech/worlds-libsql`](https://github.com/wazootech/worlds-sdk-ts/tree/main/packages/libsql) index new
triples on commit and roll the commit back if indexing fails; indexing can also
be deferred and run later with `reindex()`. Retrieval takes two hops: fuzzy
search finds subject IRIs, then SPARQL fetches the exact facts about them.

The diagrams are generated from
[`worlds-write.feynman.json`](../../docs/diagrams/worlds-write.feynman.json) and
[`worlds-read.feynman.json`](../../docs/diagrams/worlds-read.feynman.json) with the
[`feynman-diagram`](https://github.com/EthanThatOneKid/feynman-diagram) skill.

## Core concepts

**Quad store**: Manages RDF triples (subject, predicate, object, graph) with
transactional import and export.

**Search index**: Hybrid retrieval over graph literals, combining keyword FTS5
with vector similarity via an embedding service and quad chunker.

**SPARQL engine**: Evaluates declarative queries and updates against the graph
for structured traversal and reasoning, powered by the zero-dependency
[`@wazootech/sparql-engine`](https://www.npmjs.com/package/@wazootech/sparql-engine).

## Module layout

`WorldsSdk` is the portable facade. Shared modules sit under `src/client/`:

| Export                                | Role                                                 |
| ------------------------------------- | ---------------------------------------------------- |
| `@wazootech/worlds-sdk`               | Root barrel: `WorldsSdk`, interfaces, patch types    |
| `@wazootech/worlds-sdk/quad-store`    | Quad import/export API, RDF formats, patch buffering |
| `@wazootech/worlds-sdk/search-index`  | Search index interface and types                     |
| `@wazootech/worlds-sdk/sparql-engine` | SPARQL engine interface                              |
| `@wazootech/worlds-sdk/rdfjs`         | In-memory `RdfjsQuadStore` and `RdfjsSearchIndex`    |
| `@wazootech/worlds-sdk/shacl`         | Checks a write against a world's SHACL shapes        |
| `@wazootech/worlds-sdk/ai-sdk`        | Vercel AI SDK tool bindings                          |

The SPARQL engine is the external
[`@wazootech/sparql-engine`](https://www.npmjs.com/package/@wazootech/sparql-engine) package, which
implements `SparqlEngineInterface`.

For architecture documentation (package topology, runtime
model), see [ARCHITECTURE.md](../../ARCHITECTURE.md). For agent coding rules and
conventions, see [AGENTS.md](../../AGENTS.md).

## Adapters

This package provides the core in-memory RDF/JS backend. Durable backends are
the other packages in this repository, released at the same version:

| Package                                                                                                                                                                           | Persistence                | Search                           | Status                                                                                               |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- | -------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `@wazootech/worlds-sdk` (this package)                                                                                                                                            | In-memory (`MemoryStore`)  | RDF/JS keyword                   | Core client + in-memory backend                                                                      |
| [`@wazootech/worlds-libsql`](https://www.npmjs.com/package/@wazootech/worlds-libsql) ([source](https://github.com/wazootech/worlds-sdk-ts/tree/main/packages/libsql))             | SQLite / Turso Cloud       | Hybrid FTS5 + vector             | **Available** — full SDK factory (`createLibsqlWorldsSdk`)                                           |
| [`@wazootech/worlds-sqlite`](https://www.npmjs.com/package/@wazootech/worlds-sqlite) ([source](https://github.com/wazootech/worlds-sdk-ts/tree/main/packages/sqlite))             | Local file (`node:sqlite`) | Hybrid FTS5 + sqlite-vec         | **Available** — full SDK factory (`createSqliteWorldsSdk`); SQLite-family `sql-core` source of truth |
| [`@wazootech/worlds-postgres`](https://www.npmjs.com/package/@wazootech/worlds-postgres) ([source](https://github.com/wazootech/worlds-sdk-ts/tree/main/packages/postgres))       | PostgreSQL + pgvector      | Hybrid tsvector + pgvector       | **Available** — full SDK factory (`createPostgresWorldsSdk`)                                         |
| [`@wazootech/worlds-cloudflare`](https://www.npmjs.com/package/@wazootech/worlds-cloudflare) ([source](https://github.com/wazootech/worlds-sdk-ts/tree/main/packages/cloudflare)) | D1 (miniflare)             | FTS5 keyword (Vectorize planned) | **Available** — full SDK factory (`createCloudflareWorldsSdk`)                                       |
| [`@wazootech/worlds-indexeddb`](https://www.npmjs.com/package/@wazootech/worlds-indexeddb) ([source](https://github.com/wazootech/worlds-sdk-ts/tree/main/packages/indexeddb))    | Browser IndexedDB          | JS hybrid TF-IDF + cosine        | **Available** — full SDK factory (`createIndexeddbWorldsSdk`)                                        |

**Backend maturity:** All five durable backends now ship full SDK factories and
parity-green CI suites. Each assembles a quad store, hybrid search index, and
SPARQL engine through the standard `create*WorldsSdk` factory. The Deno KV
backend (`@worlds/denokv`) is
[archived](https://github.com/wazootech-archive/worlds-denokv); use `@wazootech/worlds-libsql`.

**Choosing persistence:** LibSQL is the default for hybrid FTS/vector search and
faster cold quad index preload at scale. See
[discussion #69](https://github.com/wazootech/worlds-sdk-ts/discussions/69) for
benchmark methodology.

### In-memory (dev, tests, demos)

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

## Examples

Run these in `packages/sdk`, with any `.env` file there.

| Example                          | Description                                                         | Command                                           |
| -------------------------------- | ------------------------------------------------------------------- | ------------------------------------------------- |
| Hello world                      | In-memory graph with search                                         | `bun run example:hello-world`                     |
| AI SDK                           | Vercel AI SDK tools with Gemini                                     | `bun run example:ai-sdk-hello-world`              |
| TF.js Universal Sentence Encoder | Offline TF.js USE embedding service                                 | `bun run example:tfjs-universal-sentence-encoder` |
| Holon registries                 | Named-graph registries, a projection, an ASK gate and a SHACL check | `bun run example:holon-registries`                |

For LibSQL examples, see
[`@wazootech/worlds-libsql`](https://github.com/wazootech/worlds-sdk-ts/tree/main/packages/libsql).

Agent evaluation and memory benchmarking lives in the separate
[wazoo-memorybench](https://github.com/wazootech-archive/wazoo-memorybench) repository,
successor to the archived worlds-client-evals eval harness.

## Agent skills

The [onboarding skill](../../skills/worlds-sdk-ts-onboarding/SKILL.md) walks new
contributors through the codebase in a pair-programming style — environment
setup, running examples, understanding the client architecture, and
troubleshooting common gotchas. It is not a README in disguise: it enforces an
opinionated sequence (verify before proceeding, run tests before claiming done)
that catches the "it works on my machine" class of onboarding failures.

The skill adopts a named persona (Ethan, the lead developer) and validates each
stage before moving on — Bun version, dependency install, model file presence,
example execution, full test suite. If anything fails, it cross-references the
[TROUBLESHOOTING.md](../../skills/worlds-sdk-ts-onboarding/TROUBLESHOOTING.md) instead
of guessing.

```bash
# Load the skill in your agent workspace
cp -r skills/worlds-sdk-ts-onboarding .agents/skills/
```

Ask your coding assistant: _"Load the onboarding skill and guide me through the
Worlds client."_

## Advanced

**Agent integration**: search-then-SPARQL two-hop pattern for LLM tool use with
hybrid retrieval. See [AGENTS.md](../../AGENTS.md) and
[ARCHITECTURE.md](../../ARCHITECTURE.md).

**LibSQL benchmarks**: Quad index performance methodology, regression policy,
and comparison tables live in
[`@wazootech/worlds-libsql`](https://github.com/wazootech/worlds-sdk-ts/tree/main/packages/libsql).

## Development workflow

All CI checks must pass before merging updates.

| Command         | Description                             |
| --------------- | --------------------------------------- |
| `bun run fmt`   | Format all code with `bun fmt`.         |
| `bun run lint`  | Run static analysis (Oxlint).           |
| `bun run check` | Type-check with `bun check`.            |
| `bun run test`  | Execute the test suite with `bun test`. |
| `bun run ci`    | Run complete CI pipeline sequentially.  |

Development uses the latest [Bun](https://bun.com) 1.x, at least 1.4.5 (`bun install` first).
`src/` must stay usable from Deno, Node.js and Bun alike.

`bun run build && bun run check:package` builds the npm package, installs it in
an empty project, and uses it on Node.js, Bun and Deno, which must all be on your
PATH. CI runs it on Linux and Windows.

## Releases

This package lives in the Worlds core workspace, whose packages share one
version (a Changesets `fixed` group). Every push to `main` runs the
[Publish workflow](../../.github/workflows/publish.yml), which publishes each
package whose `version` is not yet on npm:

- **Release PR** (bumps the version): merging it publishes the new version of
  `@wazootech/worlds-sdk` and of every other package in the workspace.
- **Routine PR** (no bump): the Publish job skips green with a notice. That is
  expected, not a failure.

Note each change that should ship with `bun run changeset` (a patch, unless the
change breaks callers). To release, open a PR that runs
`bun run version-packages`: it bumps the version and writes the
[changelog](CHANGELOG.md). A version with a suffix, such as `0.12.0-rc.0`, goes
to the `next` tag instead of `latest`.

npm accepts the publish because this repository's `publish.yml` is the package's
trusted publisher, so there is no npm token to store or rotate. After publishing,
a second job installs the new version from npm and checks it. If only that job
fails, re-run it on its own.

## Quicklinks

- [Documentation](https://docs.wazoo.dev)
- [Wazoo Technologies](https://wazoo.dev)
- [Support](https://github.com/wazootech/worlds-sdk-ts/issues)

Developed with [**@wazootech**](https://github.com/wazootech)
