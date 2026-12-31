# @wazootech/tools

## 0.16.16

### Patch Changes

- 3d1ed41: The packages now need `@wazootech/sparql-engine` 0.6.1 or later. Some queries return different results with it, such as those with invalid numbers, relative IRIs or annotations: read its [release notes](https://github.com/wazootech/sparql-engine/blob/main/CHANGELOG.md) and check a copy of your data first. If your app installs the engine itself, move it to 0.6.1 in the same step, so that only one copy is loaded.
- Updated dependencies [3d1ed41]
  - @wazootech/worlds-sdk@0.16.16

## 0.16.15

### Patch Changes

- Updated dependencies [5748b74]
- Updated dependencies [2ba7936]
  - @wazootech/worlds-sdk@0.16.15

## 0.16.14

### Patch Changes

- 0dc9b74: `WorldsEntityStore` writes only the terms of <https://schema.wazoo.dev/> and `https://schema.org/`. Classes such as `http://schema.org/Person` are returned with `https`. The new method `convertTerms` rewrites the entities that a world holds in older terms. Update every app that shares a world first: versions up to 0.16.12 don't see entities in the new terms and would create them again.
- f964296: `searchWorld` returns 10 results by default, not the search index's 100. The model can still ask for up to 100 with `topK`.
- Updated dependencies [5893946]
  - @wazootech/worlds-sdk@0.16.14

## 0.16.13

### Patch Changes

- d27fc6c: `WorldsEntityStore` also reads, updates and deletes entities stored in the terms of <https://schema.wazoo.dev/>, and still writes the older ones. `https://schema.org/Person` and `http://schema.org/Person` count as the same class when an entity is matched. Reading one entity no longer reads the whole world.
- Updated dependencies [826f5a0]
  - @wazootech/worlds-sdk@0.16.13

## 0.16.12

### Patch Changes

- @wazootech/worlds-sdk@0.16.12

## 0.16.11

### Patch Changes

- @wazootech/worlds-sdk@0.16.11

## 0.16.10

### Patch Changes

- @wazootech/worlds-sdk@0.16.10

## 0.16.9

### Patch Changes

- @wazootech/worlds-sdk@0.16.9

## 0.16.8

### Patch Changes

- Updated dependencies [83ae8ed]
  - @wazootech/worlds-sdk@0.16.8

## 0.16.7

### Patch Changes

- Updated dependencies
  - @wazootech/worlds-sdk@0.16.7

## 0.16.6

### Patch Changes

- @wazootech/worlds-sdk@0.16.6

## 0.16.5

### Patch Changes

- @wazootech/worlds-sdk@0.16.5

## 0.16.4

### Patch Changes

- Updated dependencies [37eefa7]
- Updated dependencies [4ddaa86]
- Updated dependencies [22a37a1]
- Updated dependencies [d4af0a6]
- Updated dependencies [ff7eaca]
  - @wazootech/worlds-sdk@0.16.4

## 0.16.3

### Patch Changes

- Updated dependencies [1479fc8]
  - @wazootech/worlds-sdk@0.16.3

## 0.16.2

### Patch Changes

- Updated dependencies [0940f5f]
- Updated dependencies [0940f5f]
- Updated dependencies [d57d64c]
- Updated dependencies [e7c4229]
  - @wazootech/worlds-sdk@0.16.2

## 0.16.1

### Patch Changes

- 9f33b5e: `@wazootech/worlds-sdk/search-index` now exports `FTS_STOPWORDS`, `queryWords` and `cosineSimilarity`, and every store uses them and the SDK's `buildSearchResultId` (now synchronous everywhere) and `DEFAULT_RRF_K`. IndexedDB keyword search now drops "please" like the SQL stores, and a query of only stopwords searches all its words instead of finding nothing; `cosineSimilarity` from `@wazootech/worlds-indexeddb` and `@wazootech/tools` now throws on vectors of different lengths instead of returning 0 or comparing a prefix; IndexedDB search skips chunks embedded at another width, and `EntityResolver` compares names when two embeddings differ in width.
- Updated dependencies [e0060bf]
- Updated dependencies [fc25266]
- Updated dependencies [5b779c6]
- Updated dependencies [9f33b5e]
  - @wazootech/worlds-sdk@0.16.1

## 0.16.0

### Minor Changes

- The Worlds core now releases from one repository at one version. The SDK, its
  tools and its storage packages (SQLite, libSQL, IndexedDB, Postgres and
  Cloudflare) are all 0.16.0 and are tested together before each release, so any
  set of them at the same version works together. Upgrade them together.

### Patch Changes

- Updated dependencies [3953846]
- Updated dependencies
  - @wazootech/worlds-sdk@0.16.0
