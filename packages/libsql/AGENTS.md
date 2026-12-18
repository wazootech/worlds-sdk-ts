# AI agent coding guidelines

## Setup

This package lives in the Worlds core workspace (`wazootech/worlds-sdk-ts`).
Run `bun install` and `bun run ci` from the repository root: format, lint,
build, type check and tests for every package. In this folder, `bun run test`
and `bun run check` cover just this package; run `bun run build` at the root
first, because this package imports the SDK's built files.

## Conventions

- This folder is the `@wazootech/worlds-libsql` package. Keep imports local to
  this folder and use `@/libsql/...` for in-repo absolute imports.
- Public exports live in `exports` in `package.json`, with a matching `entry` in
  `tsdown.config.ts`; keep `src/mod.ts` as the root barrel.
  `scripts/package-exports.json` lists every exported name: update it when you add
  or remove one on purpose.
- Follow the existing JSDoc and naming style in the source files.
- Run `bun run fmt` before committing, then `bun run ci` before merging, both
  from the repository root.
  `bun fmt` and `bun check` run a same-named `package.json` script if one
  exists, so the scripts call `bun fmt --no-script` and `bun check --no-script`.
- After writing tests, run `bun run mutation --mutate src/libsql/libsql-text-column.ts`
  on the source files they cover, one by one or with commas. Add `:10-40` to a path
  to check only those lines. Stryker changes the code in small ways and lists each
  change that no test noticed ("Survived"). Read that list: each one is a gap in the
  tests, or a change that makes no difference. Don't write a test just to raise the
  score, and don't run it in CI.

## Runtime-neutral tests and benches

Tests use `node:test` and `node:assert/strict` (`rejected()` in
`src/libsql/libsql-test-fixtures.ts` stands in for `assertRejects`), so the
suite is runtime-neutral and the code stays Node-compatible. Benches register
through `benchmarks/shared/bench.ts` (mitata) and run with
`bun benchmarks/<name>.bench.ts`. All tests run against local libsql databases;
none runs against a real Turso server.

## Publishing

The published package is `dist/`, which `bun run build` makes. Nothing is bundled
into it: `deps` in `tsdown.config.ts` fails the build if that changes.
`dependencies` holds what the built files import, plus `@langchain/core`, which
`@langchain/textsplitters` needs but doesn't install itself. The built JavaScript
never loads `@libsql/client`; only the types name it, and the caller passes the
client in. Keep it that way, so Cloudflare Workers can use the web client.

After a change to exports, dependencies or the build, run
`bun run build && bun run check:package`. Merging a new `version` to `main`
publishes it to npm (see [Releases](README.md#releases)). Never run `npm publish`
by hand.
