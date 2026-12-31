# AI agent coding guidelines

## D1 read costs

Before changing a D1 read, run `bun run d1:check` from the repository root
after `bun run build`. Run it again after the change. It uses local Miniflare
and compares query counts and rows read with the inline snapshot in
`scripts/d1-scorecard/run.ts`.
The shared layouts have two worlds. Only `indexed` has the world indexes.

CI fails on any count change, including improvements. For an intentional
change, run `bun run d1:update`, review the diff, and explain it in the PR.
Keep the fixture and the page boundary cases fixed when comparing costs.

## Code health

Family-wide rules live in the
[wazootech workspace constitution](https://github.com/wazootech/workspace/blob/main/AGENTS.md#code-health-standards);
this repo's specifics:

- Before pushing, run `bun run ci` at the Worlds core repository root (format
  check, lint, build, type check, tests). The
  toolchain is Bun: `bun fmt --no-script`, Oxlint
  (`oxlint --deny-warnings`, the root `.oxlintrc.json`), `bun check --no-script`
  (`tsc`), `bun test`. Code and tests are Node-compatible (`node:test`,
  `node:assert/strict`, `node:*` APIs); the suite also passed on Deno before the
  cutover (#104), but nothing in CI runs it there now.
- After writing tests, run
  `bun run mutation --mutate src/cloudflare/inference/load-asserted-quads.ts` on the
  source files they cover, one by one or with commas. Add `:10-40` to a path to
  check only those lines. Stryker changes the code in small ways and lists each
  change that no test noticed ("Survived"). Read that list: each one is a gap in the
  tests, or a change that makes no difference. Don't write a test just to raise the
  score, and don't run it in CI.
- Install with `bun install --frozen-lockfile --ignore-scripts` at the root.
- Type checking is strict; do not weaken it.
- Tests run on miniflare (D1 and Vectorize emulation); never point them or
  `scripts/verify-vectorize.ts` at a real Cloudflare account from CI.
- Actions in the root `.github/workflows/` are pinned to full commit SHAs. Bun is the
  one toolchain that floats (`bun-version: "1.x"`, owner decision in
  wazootech/workspace#50); installs are frozen (`bun install --frozen-lockfile`).
- `secret-scan.yml` runs gitleaks on every PR and push to `main`; report
  findings, never suppress them.
- `code-health.yml` enforces the file-length limit (120 lines of code per source
  file, 300 per test; blank, comment, and import lines excluded) and fails the
  build on a violation. The only exceptions are an explicit, commented allowlist
  in the workflow that may only shrink (`d1-rdfjs-store.ts`). The
  TODO/FIXME-without-issue check stays warn-only.
- `.github/CODEOWNERS` and `renovate.json` are present; Renovate only acts where
  the org has the Renovate GitHub App installed.

## Publishing

The published package is `dist/`, which `bun run build` makes. Nothing is bundled
into it: `deps` in `tsdown.config.ts` fails the build if that changes.
`dependencies` holds what the built files import, plus `@langchain/core`, which
`@langchain/textsplitters` needs but doesn't install itself.

Public exports live in `exports` in `package.json`, with a matching `entry` in
`tsdown.config.ts`. `scripts/package-exports.json` lists every exported name:
update it when you add or remove one on purpose.

After a change to exports, dependencies or the build, run
`bun run build && bun run check:package`. It installs the packed package in an
empty project, runs `scripts/package-scenario.mjs` on Node.js, Bun and Deno and
in a Worker (miniflare, with a Durable Object and D1), and fails if the Worker
holds two copies of one of our packages. Keep it local: no Cloudflare account.

Merging a new `version` to `main` publishes it to npm (see
[Releases](README.md#releases)). Never run `npm publish` by hand.
