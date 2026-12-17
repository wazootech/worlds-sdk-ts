# @wazootech/tools Agent Guide

This package holds Vercel AI SDK integration tools for Wazoo and Worlds. It
lives in the Worlds core workspace (`wazootech/worlds-sdk-ts`), so install,
format, lint and `bun run ci` run from the repository root.

## Commands

- `bun install` (at the root) - Install dependencies.
- `bun run check` - Type check (`bun check`).
- `bun test` - Run unit tests (`node:test`; the same files also run on Deno).
- `bun run ci` (at the root) - Format check, Oxlint, build, type check, tests.
- `bun run build` - Build the published package into `dist/`.
- `bun run check:package` - Pack `dist/`, install that file in an empty project,
  and use it on Node.js, Bun and Deno.

## Code health

Family-wide rules live in the
[wazootech workspace constitution](https://github.com/wazootech/workspace/blob/main/AGENTS.md#code-health-standards);
this repo's specifics:

- Before pushing, run `bun run ci` at the root (fmt, lint, build, check, test); CI runs
  it on every pull request and push to `main`.
- After writing tests, run `bun run mutation --mutate src/entity-matching.ts` on the
  source files they cover, one by one or with commas. Add `:10-40` to a path to
  check only those lines. Stryker changes the code in small ways and lists each
  change that no test noticed ("Survived"). Read that list: each one is a gap in the
  tests, or a change that makes no difference. Don't write a test just to raise the
  score, and don't run it in CI.
- `oxlint --deny-warnings` enforces `no-explicit-any` and `ban-ts-comment` (no
  `@ts-ignore`), and `tsconfig.json` sets `strict: true`.
- Public exports live in `exports` in `package.json`, with a matching `entry` in
  `tsdown.config.ts`. `scripts/package-exports.json` lists every exported name:
  update it when you add or remove one on purpose.
- Nothing is bundled into `dist/`: `deps` in `tsdown.config.ts` fails the build if
  that changes. `dependencies` holds only what the built files import.
- After a change to exports, dependencies or the build, run
  `bun run build && bun run check:package`. Merging a new `version` to `main`
  publishes it to npm (see [Releases](README.md#releases)). Never run
  `npm publish` by hand.
- `secret-scan.yml` runs gitleaks on every pull request and push to `main`;
  never commit credentials.
- Workflow actions are pinned to full commit SHAs with a version comment, and CI
  installs with `bun install --frozen-lockfile`, so commit any `bun.lock`
  change. `oven-sh/setup-bun` uses `bun-version: "1.x"` on purpose (Bun is the
  one unpinned toolchain).
- `code-health.yml` enforces file length (120 lines of code per source file, 300
  per test; blank, comment, and import/re-export lines excluded; no allowlisted
  exceptions) and warns on `TODO`/`FIXME` without an issue link.
- `.github/CODEOWNERS` routes review to the repo owner.
