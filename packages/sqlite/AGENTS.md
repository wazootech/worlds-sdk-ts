# AI agent coding guidelines

- This repo is the standalone `@wazootech/worlds-sqlite` package and the **source of truth
  for SQLite-family SQL logic**. Keep imports local to this repo and use
  `@/sqlite/...` for in-repo absolute imports.
- **`src/sql-core/` must stay driver-free.** Modules there may only emit inert
  `{sql, args}` plans or pure strings — never import `node:sqlite`,
  `@libsql/client`, `sqlite-vec`, or any other driver/extension. The
  allowlist-based gate is `bun run sql-core:purity`; extend its allowlist only
  for shared, driver-free dependencies.
- Public exports live in `exports` in `package.json`, with a matching `entry` in
  `tsdown.config.ts`; keep `src/mod.ts` as the root barrel and
  `src/sql-core/mod.ts` as the `./sql-core` barrel.
  `scripts/package-exports.json` lists every exported name: update it when you add
  or remove one on purpose.
- The published package is `dist/`, which `bun run build` makes. Nothing is
  bundled into it: `deps` in `tsdown.config.ts` fails the build if that changes.
  `dependencies` holds what the built files import, plus `@langchain/core`, which
  `@langchain/textsplitters` needs but doesn't install itself.
- After a change to exports, dependencies or the build, run
  `bun run build` at the repository root, then `bun run check:package` here.
  This package releases with the Worlds core (see [Releases](README.md#releases)).
  Never run `npm publish` by hand.
- Follow the existing JSDoc and naming style in the source files (symbol-name
  first sentence; file names match the dominant exported symbol).
- This package lives in the Worlds core workspace (`wazootech/worlds-sdk-ts`).
  Run `bun install` (Bun 1.4.5 or newer), `bun run fmt` before committing and
  `bun run ci` before merging, all from the repository root. Run `bun run build`
  at the root before `bun run test` or `bun run check` here, because this package
  imports the SDK's built files. Benchmarks that could shift with query changes:
  check the CI bench gate (see `benchmarks/README.md`).
- After writing tests, run `bun run mutation --mutate src/sql-core/fts-value.ts` on
  the source files they cover, one by one or with commas. Add `:10-40` to a path to
  check only those lines. Stryker changes the code in small ways and lists each
  change that no test noticed ("Survived"). Read that list: each one is a gap in the
  tests, or a change that makes no difference. Don't write a test just to raise the
  score, and don't add a full run to CI. On pull requests, `mutation-pr.yml` (a
  pilot, wazootech/workspace#103) mutates only the changed lines with the tests
  that import them and comments the survivors; it never fails on them, and the
  `no-mutation` label skips it.
- `code-health.yml` fails on a file over 120 lines of code (300 for tests);
  files that were already over it are listed there with a ceiling that only
  shrinks. A `TODO`/`FIXME` without an issue link only warns. The family-wide
  rules are in the
  [wazootech workspace constitution](https://github.com/wazootech/workspace/blob/main/AGENTS.md#code-health-standards).
