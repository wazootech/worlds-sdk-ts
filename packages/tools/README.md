# @wazootech/tools

[![npm](https://img.shields.io/npm/v/%40wazootech%2Ftools)](https://www.npmjs.com/package/@wazootech/tools)
[![npm downloads](https://img.shields.io/npm/dm/%40wazootech%2Ftools)](https://www.npmjs.com/package/@wazootech/tools)

Vercel AI SDK tools integration for Wazoo and Worlds knowledge graphs.

## Installation

```sh
npm install @wazootech/tools ai       # Node.js 22 or newer
bun add @wazootech/tools ai           # Bun
deno add npm:@wazootech/tools npm:ai  # Deno
```

Deno waits a day before it installs a new release. To get one sooner, add
`--minimum-dependency-age=0` to the command.

The tools are for version 7 of the [AI SDK](https://ai-sdk.dev) (`ai`), the only
framework this package supports. Your app also needs a model provider, such as
`@ai-sdk/google`, and a Worlds client: the example below uses
`@wazootech/worlds-sdk` and `@wazootech/sparql-engine`.

Versions up to 0.2.1 were published on JSR as `@wazoo/tools`. The import paths and
exports are the same. Move every Wazoo package in an app at once, because an app
that mixes old and new names loads two copies of the SPARQL engine, and two copies
can merge unrelated blank nodes in stored data.

## Quick Start

```typescript
import { generateText } from "ai";
import { google } from "@ai-sdk/google";
import { WorldsSdk } from "@wazootech/worlds-sdk";
import { MemoryStore, WazooSparqlEngine } from "@wazootech/sparql-engine";
import { RdfjsQuadStore, RdfjsSearchIndex } from "@wazootech/worlds-sdk/rdfjs";
import { createTools } from "@wazootech/tools";

const store = new MemoryStore();
const worlds = new WorldsSdk({
  quadStore: new RdfjsQuadStore({ store }),
  searchIndex: new RdfjsSearchIndex(store),
  sparqlEngine: new WazooSparqlEngine({ store }),
});

const tools = createTools({
  client: worlds,
});

const { text } = await generateText({
  model: google("gemini-3.8-flash"),
  tools: { ...tools },
  prompt:
    "Find all entities in the knowledge base and describe their relations.",
});
```

## Included Tools

- `createTools`: full lifecycle surface for a self-managing agent.
- `createRecallTools`: read-only `searchWorld` and `executeSparql`.
- `createIngestTools`: RDF import/export, read-only verification SPARQL, and
  optional `resolveEntity`.
- `createAdministrativeTools`: RDF import/export, `reindexWorld`, writable
  SPARQL when explicitly enabled, and optional `resolveEntity`.

`searchWorld` supports optional two-stage retrieval: pass `searchOptions.rerank`
with a caller-supplied AI SDK `RerankingModel` (e.g.
`cohere.reranking("rerank-v3.5")`) to recall generously, reorder with the
cross-encoder, and cut to `topN`. A reranker failure degrades ordering, not the
tool call. The reranking model is caller-supplied, so no provider dependency is
bundled here.

The full surface is intentionally available as a one-size-fits-all starting
point. Phase-specific factories prevent recall agents from seeing mutation and
identity-management capabilities they should not invoke.

Give a recall agent a Wazoo API key scoped to `data:read` as well. The tools
refuse SPARQL updates unless `allowUpdates` is on, but the key is a second
layer: if the tools or that check are ever wrong, the server still refuses the
write.

The tools also bound what the model can ask for: `executeSparql` lowers a
`timeoutMs` above 5000 ms to 5000 ms, and `searchWorld` refuses a `topK` above 100. Both match the hosted Worlds API.
`searchWorld` returns 10 results unless the model sets `topK`, to keep the
conversation small.

The identity layer persists canonical entities, aliases, and co-reference links
through `WorldsEntityStore` when backed by a Worlds SDK client. Canonical IDs
are generated once by code and never derived from mutable names or ontology
fields.

`WorldsEntityStore` reads with SPARQL queries. It adds facts with `import` and
removes outdated ones with a SPARQL update, so its client needs to be allowed to
do all three. IDs, classes and scoped URNs must be absolute IRIs, such as
`urn:person:s1/melanie`.

The store writes the terms of <https://schema.wazoo.dev/>, and schema.org terms with
`https://schema.org/`. A class such as `http://schema.org/Person` is stored and
returned as `https://schema.org/Person`. A `schema:identifier` that the store didn't
write is left alone.

### Entities in older terms

Older versions wrote `https://wazoo.dev/identity#` and `http://schema.org/`. The
store still reads those, also when one entity mixes them with the new terms, and
`put` rewrites the entity it stores. To convert all entities of a world:

```typescript
const converted = await new WorldsEntityStore(worlds).convertTerms();
```

`converted` is the number of entities that changed. Entity IDs, aliases and what the
store returns stay the same.

- Versions up to 0.16.12 don't see entities in the new terms and would create them
  again. First update every app that uses the world.
- Export the world first, and run this while nothing else writes entities.
- It is safe to run twice. If it stops part way, run it again. It returns 0 once
  nothing is left.
- The version that first read the new terms still writes the older ones. If an app
  used it after the conversion, update that app and convert again.
- If an entity has different values in both terms, such as two names, only the one
  that the store returns is kept.

## Development

At the repository root, `bun install` sets up and `bun run ci` runs every check
on the source. `bun run build && bun run check:package` builds the npm packages,
installs each in an empty project, and uses it on Node.js, Bun and Deno, which must all be on your
PATH. CI runs that on Linux and Windows.

## Releases

This package releases with the rest of the Worlds core at one shared version;
see [Releases](../sdk/README.md#releases).
Versions before 0.16.0 were published from the old `wazootech-archive/wazoo-tools` repository.

## License

[MIT](LICENSE)
