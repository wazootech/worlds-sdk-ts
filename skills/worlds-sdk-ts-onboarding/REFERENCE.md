# Codebase reference and introduction

This document provides a high-level walkthrough of the `@wazootech/worlds-sdk`
architecture, listing the key entry points, testing procedures, and the
front-to-back integration plan.

## Architecture overview

The Worlds Client is a unified neurosymbolic runtime facade fusing three main
primitives:

1. **Graph Store**: An RDF hexastore persistence layer (implementing
   `*RdfjsStore` and `*QuadStore`).
2. **Search Index**: A hybrid search index supporting Vector Semantic similarity
   and SQLite FTS5 Keyword search.
3. **SPARQL Engine**: A query evaluator (the Wazoo engine) for graph traversal
   and reasoning.

```mermaid
graph TD
    Client[Client Facade] --> QuadStore[Quad Store Interface]
    Client --> SearchIndex[Search Index Interface]
    Client --> SparqlEngine[SPARQL Engine Interface]
    
    QuadStore --> RdfjsQuadStore[RDF/JS In-Memory Store]
    SearchIndex --> RdfjsSearchIndex[RDF/JS In-Memory Search]
    SparqlEngine --> Wazoo[Wazoo SPARQL Engine]
```

## Files to discover in the workspace

Read these workspace files at runtime using the Read tool. Paths are relative to
the workspace root:

| File                                        | Purpose                                                           |
| ------------------------------------------- | ----------------------------------------------------------------- |
| `packages/sdk/package.json`                 | Package metadata, export map, scripts and dependencies            |
| `packages/sdk/README.md`                    | Project overview, quickstart, adapter ecosystem                   |
| `AGENTS.md`                                 | Coding conventions, glossary, import rules, agent prompt contract |
| `packages/sdk/examples/hello-world/main.ts` | Minimal in-memory client demonstration                            |
| `packages/sdk/src/client/client.ts`         | Core `Client` orchestration layer                                 |
| `packages/sdk/src/client/client.test.ts`    | Client integration test suite                                     |

## Tests to run

Before running tests or examples, install dependencies and execute package build
scripts:

```bash
bun install
```

To verify the local installation, run:

```bash
# Run all tests (from the repository root or packages/sdk)
bun run test

# Run only the core client test suite
cd packages/sdk && bun test src/client/client.test.ts
```

## Ecosystem integration and peripherals

The ultimate goal of mastering the client SDK is to build new full-stack
projects and peripherals on top of the worlds ecosystem.

### Ecosystem peripherals and prior art

- **Conceptual Prior Art**: One common-sense application of the worlds client is
  a general cloud platform that acts like a SaaS-layer dashboard user interface
  and REST API on top of the worlds client.
- **Ecosystem Goal**: Use the client library to develop new peripherals,
  developer tools, or full-stack interfaces on top of the worlds knowledge
  engine.

### Package installation

Instead of using complex local linking tools like `yalc` or `npm link`, install
the package from npm:

```bash
# Node.js projects
npm install @wazootech/worlds-sdk

# Bun projects
bun add @wazootech/worlds-sdk

# Yarn projects
yarn add @wazootech/worlds-sdk

# Pnpm projects
pnpm add @wazootech/worlds-sdk

# Deno projects
deno add npm:@wazootech/worlds-sdk
```

### API interactions for user interface development

When building UI views, follow these two patterns to retrieve and mutate data:

#### Data retrieval (Search-then-SPARQL)

1. **Search**: Search for user queries or labels to discover subject IRIs.
   ```typescript
   const searchResponse = await client.search({ query: "Harry Potter" });
   const subjectUri = searchResponse.results[0].subject;
   ```
2. **Traverse**: Fetch structured data using subject-bound SPARQL queries.
   ```typescript
   const sparqlResponse = await client.sparql({
     query: `SELECT ?p ?o WHERE { <${subjectUri}> ?p ?o }`,
   });
   ```

#### Data mutation

- Use `client.import()` to transactionalize additions/merges.
  ```typescript
  await client.import({
    source: {
      kind: "serialized",
      contentType: "text/turtle",
      data: `<http://example.com/s> <http://example.com/p> "new value" .`,
    },
  });
  ```
