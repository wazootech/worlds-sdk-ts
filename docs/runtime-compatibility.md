# Runtime compatibility

`@wazootech/worlds-sdk` is developed and tested with Bun and published to npm as compiled
JavaScript with type declarations. Development does not use Deno, but the
published package must run on it, and `src/` uses no Deno-only APIs.

CI tests the packed package on every pull request (`bun run check:package`): it
installs with npm, loads all 12 exports on Node.js, Bun and Deno, compares what
the main ones return, and type-checks every exported name. After a publish, the
`Consumer smoke` workflow installs the new version with Bun and Yarn, then runs
and type-checks import, search and SPARQL.

## Matrix

Measured 2026-12-02 with the package that became 0.11.3, installed from a local
registry: Node.js 24.11, npm 11.6, Bun 1.4.5, Deno 2.9.8, pnpm 12.11, Yarn 4.9.2.

| Toolchain          | Install                              | Core + `/rdfjs` (import, search, SPARQL) | Every subpath imports | TypeScript types |
| ------------------ | ------------------------------------ | ---------------------------------------- | --------------------- | ---------------- |
| Node.js + npm      | `npm install @wazootech/worlds-sdk`  | Yes                                      | 12 of 12              | Yes              |
| Bun                | `bun add @wazootech/worlds-sdk`      | Yes                                      | 12 of 12              | Yes              |
| Deno               | `deno add npm:@wazootech/worlds-sdk` | Yes                                      | 12 of 12, see below   | Yes              |
| pnpm 12            | `pnpm add @wazootech/worlds-sdk`     | Yes                                      | 12 of 12, see below   | Not tested       |
| Yarn 4             | `yarn add @wazootech/worlds-sdk`     | Yes                                      | Not tested            | Yes              |
| Cloudflare Workers | n/a                                  | Not tested, see below                    | Not tested            | Not tested       |

Yarn is Yarn 4 (Berry) through Corepack with `nodeLinker: node-modules`. Yarn
Classic (1.x) and Plug'n'Play were not tried.

Cloudflare Workers is deliberately untested until someone needs it: a Workers
check needs a `wrangler` project and a deploy target that nothing here uses yet.
Open an issue with the use case to change that.

## Known limitations

- **`@wazootech/worlds-sdk/wazoo` does not work on Deno.** It loads, but every call fails
  with `Cannot read properties of undefined (reading 'code')` before a request is
  sent. The cause is in `@wazootech/worlds-client`
  ([worlds-client-ts#42](https://github.com/wazootech/worlds-client-ts/issues/42)).
  The JSR releases have the same problem. Node.js and Bun are fine.
- **`pnpm add` exits 1 on pnpm 12.** The packages are installed and all 12
  subpaths work, but pnpm reports `ERR_PNPM_IGNORED_BUILDS` for `core-js@3.29.1` (a
  build script pulled in through the TensorFlow.js dependency) and fails the
  command. Run `pnpm approve-builds` or allow that build in the project's pnpm
  settings.
- **Type-checking `@wazootech/worlds-sdk/ai-sdk` without `skipLibCheck` needs
  `@types/json-schema`.** The types of `ai` import it, but `ai` doesn't install it.
