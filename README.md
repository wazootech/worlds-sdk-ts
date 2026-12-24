# Worlds core

Give an agent a knowledge graph it can search and query with SPARQL. This
repository holds the Worlds core packages, which release together at one
version.

| Package                        | Folder                                       | npm                                                                                          |
| ------------------------------ | -------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `@wazootech/worlds-sdk`        | [`packages/sdk`](packages/sdk)               | [`@wazootech/worlds-sdk`](https://www.npmjs.com/package/@wazootech/worlds-sdk)               |
| `@wazootech/tools`             | [`packages/tools`](packages/tools)           | [`@wazootech/tools`](https://www.npmjs.com/package/@wazootech/tools)                         |
| `@wazootech/worlds-cloudflare` | [`packages/cloudflare`](packages/cloudflare) | [`@wazootech/worlds-cloudflare`](https://www.npmjs.com/package/@wazootech/worlds-cloudflare) |
| `@wazootech/worlds-sqlite`     | [`packages/sqlite`](packages/sqlite)         | [`@wazootech/worlds-sqlite`](https://www.npmjs.com/package/@wazootech/worlds-sqlite)         |

Start with the [SDK's README](packages/sdk/README.md).

The Postgres, libSQL and IndexedDB stores are
[parked](ARCHITECTURE.md#parked-backends).

## Develop

Owner: [@wazootech](https://github.com/wazootech). Set up, check and test
everything with [Bun](https://bun.com):

```sh
bun install
bun run ci
```

[`AGENTS.md`](AGENTS.md) has the conventions, and
[`ARCHITECTURE.md`](ARCHITECTURE.md) the design. Decisions, accepted or proposed,
are in [`docs/adr`](docs/adr).

## Release

Every package shares one version, through a Changesets `fixed` group. See
[`.changeset/README.md`](.changeset/README.md).

## License

[MIT](LICENSE)
