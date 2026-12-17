# AI agent coding guidelines

- This repo is the standalone `@wazootech/worlds-postgres` package. Keep imports local to
  this repo and use `@/postgres/...` for in-repo absolute imports.
- Public exports live in `exports` in `package.json`, with a matching `entry` in
  `tsdown.config.ts`; keep `src/mod.ts` as the root barrel.
  `scripts/package-exports.json` lists every exported name: update it when you add
  or remove one on purpose.
- The published package is `dist/`, which `bun run build` makes. Nothing is
  bundled into it: `deps` in `tsdown.config.ts` fails the build if that changes.
  `dependencies` holds only what the built files import, plus `@types/emscripten`,
  which PGlite's types need and `src/postgres/sql/pglite-adapter.ts` references
  for consumers on TypeScript 7. Only the main export may
  load PGlite, so an app that uses `./sdk` with a server doesn't load it.
- After a change to exports, dependencies or the build, run
  `bun run build && bun run check:package`. Merging a new `version` to `main`
  publishes it to npm (see [Releases](README.md#releases)). Never run
  `npm publish` by hand.
- Follow the existing JSDoc and naming style in the source files.
- Tooling is Bun, run from the Worlds core repository root: `bun install`, then
  `bun run ci` (format, lint, build, type check, tests). Format with
  `bun fmt --no-script`.
- After writing tests, run
  `bun run mutation --mutate src/postgres/sql/pglite-adapter.ts` on the source files
  they cover, one by one or with commas. Add `:10-40` to a path to check only those
  lines. Stryker changes the code in small ways and lists each change that no test
  noticed ("Survived"). Read that list: each one is a gap in the tests, or a change
  that makes no difference. Don't write a test just to raise the score, and don't
  run it in CI.
- Tests use `node:test` and `node:assert/strict` (plus the helpers in
  `src/postgres/testing/assertions.ts`), so keep tests and source free of
  `Deno.*` APIs and `@std/*` imports; the package still serves Deno consumers.
