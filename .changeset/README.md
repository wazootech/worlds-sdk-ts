# Changesets

Every package in this workspace releases at one shared version: the `fixed`
group in [`config.json`](config.json). To note a change for the next release,
run `bun run changeset` and commit the file it writes here.

To release, open a pull request that runs `bun run version-packages`. It
bumps every package to the next version and writes their changelogs. Merging it
publishes them ([`publish.yml`](../.github/workflows/publish.yml)).
