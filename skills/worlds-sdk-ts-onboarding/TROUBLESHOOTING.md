# Troubleshooting and gotchas decision tree

Use this guide to diagnose and resolve common errors and environment issues
encountered when setting up or developing in the `wazoo-worlds` repository.

## Bun command errors

```
Is Bun installed on your machine?
  ├── [No]  ──> Go to https://bun.com and install Bun 1.4.5.
  └── [Yes] ──> Is it 1.4.5 or newer (bun --version)?
                  ├── [No]  ──> Run: bun upgrade
                  └── [Yes] ──> 1. Run: bun install
                                2. Run a script from the workspace package.json
```

### Symptoms

- Command `bun` not found.
- `bun fmt` or `bun check` report "Script not found": the installed Bun is too
  old; those commands first ship in 1.4.5.
- Package resolution failures for `@std/encoding`: it comes from JSR, so
  `bunfig.toml` must map the `@jsr` scope.

## TensorFlow.js USE offline models missing

```
Are you running Semantic Search and getting file loading errors?
  ├── [Yes] ──> Did you run the TFJS-USE download task?
  │               ├── [No]  ──> Run in packages/sdk: bun run download:tfjs-use
  │               └── [Yes] ──> From the workspace root, check if 'packages/sdk/examples/tfjs-universal-sentence-encoder/models/' contains .bin and .json files.
  └── [No]  ──> Continue setup.
```

### Symptoms

- Search functions return empty arrays.
- Runtime errors like
  `TypeError: Cannot read properties of undefined (reading 'load')` or model
  fetch failures.
- Offline vectorization throws file-not-found exceptions.

## Missing environment variables

```
Running the AI SDK example and getting API key errors?
  ├── [Yes] ──> Do you have a '.env' file in packages/sdk with your API key?
  │               ├── [No]  ──> Create 'packages/sdk/.env' containing the required provider key (e.g., GEMINI_API_KEY=your_key)
  │               └── [Yes] ──> Bun loads it from the folder you run in. Run 'bun run example:ai-sdk-hello-world' from packages/sdk,
  │                             and verify that your key has permissions for the configured model.
  └── [No]  ──> Continue setup.
```

### Symptoms

- Error: `API_KEY_INVALID` or `API key not found`.
- Google Generative AI crashes on instantiation.

## Formatting, lint, or Unix line endings checks failing in CI

```
Are your changes rejected by the CI formatting pipeline?
  ├── [Yes] ──> Are you on a Windows machine?
  │               ├── [Yes] ──> 1. Set Git line endings to LF: git config core.autocrlf false
  │               │             2. Run formatter: bun run fmt
  │               └── [No]  ──> Run formatter: bun run fmt
  └── [No]  ──> Check bun run lint output.
```

### Symptoms

- CI check `fmt:check` fails.
- Formatting differences in Git diff showing `\r\n` (CRLF) characters.

## Build and import convention errors

```
Are you getting import resolution errors from the tests or from 'bun run build'?
  ├── [Yes] ──> Search modified files under 'packages/sdk/src/' in the workspace for imports starting with '@wazootech/worlds-sdk'
  │               ├── [Found] ──> Replace them with relative imports or '@/' (e.g. '@/client/quad-store/mod.ts').
  │               └── [None]  ──> Read the package name in the build error, and see 'deps' in tsdown.config.ts.
  └── [No]  ──> Continue setup.
```

### Symptoms

- `bun run build` says a package "is imported in … but is not included in
  deps.onlyImport" or "is located in node_modules but is not included in
  deps.onlyBundle".
- `bun run check:package` says the exports differ from
  `packages/sdk/scripts/package-exports.json`: update that file if you changed them on purpose.

## Installing the client package in full-stack projects or console prior art

```
Integrating this client into a new project or checking out console prior art?
  ├── [Step 1] ──> Initialize your Node/Bun project or checkout the prior art repository.
  ├── [Step 2] ──> In the project directory, run:
  │                  ├── [Using Node/npm] ──> npm install @wazootech/worlds-sdk
  │                  ├── [Using Bun]      ──> bun add @wazootech/worlds-sdk
  │                  └── [Using Yarn]     ──> yarn add @wazootech/worlds-sdk
  └── [Step 3] ──> Import and configure the Client to start building your application.
```
